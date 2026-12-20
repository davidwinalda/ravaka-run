"""
Ravaka Run SDK — contract-based execution for AI operations.

    from ravaka_run import create_client, create_contract, create_rule, create_policy

    ai = create_client("http://localhost:8080")
    Invoice = create_contract(
        id="invoice.extract", version=1,
        task="Extract the invoice fields exactly.",
        output_schema={"type": "object", "required": ["invoice_id", "total"]},
        rules=[create_rule.consistency("balanced_total", "output.total == output.subtotal + output.tax")],
        policy=create_policy(attempts=3, budget_usd=0.01),
    )

    run = ai.run(Invoice, input={"text": "..."}, trusted={"source": {...}})
    if run["status"] == "verified":
        print(run["result"])
    else:
        print(ai.explain(run))
"""

from __future__ import annotations

__version__ = "0.1.0"

import hashlib
import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Iterable, List, Optional, Union

TERMINAL = ("verified", "failed", "blocked", "cancelled")


# --------------------------------------------------------------------- errors


class RavakaError(Exception):
    def __init__(self, status: int, code: str, message: str, body: Any = None, hint: Optional[str] = None):
        super().__init__(f"{message} — {hint}" if hint else message)
        self.status = status
        self.code = code
        self.body = body
        self.hint = hint


class RavakaTimeoutError(Exception):
    def __init__(self, run_id: str, timeout_ms: int):
        super().__init__(
            f"run {run_id} did not reach a terminal state within {timeout_ms}ms — it is still running "
            f"on the server; call ai.wait_for_run({run_id!r}) or ai.cancel_run({run_id!r})"
        )
        self.run_id = run_id


# ------------------------------------------------------------------ contracts


@dataclass
class Contract:
    id: str
    version: int
    task: str
    output_schema: Dict[str, Any]
    rules: List[Dict[str, Any]] = field(default_factory=list)
    policy: Dict[str, Any] = field(default_factory=dict)
    mock_action: Optional[str] = None
    context: Optional[List[str]] = None

    @property
    def key(self) -> str:
        return f"{self.id}@{self.version}"

    def definition(self) -> Dict[str, Any]:
        d: Dict[str, Any] = {
            "id": self.id,
            "version": self.version,
            "task": self.task,
            "outputSchema": self.output_schema,
            "rules": self.rules,
            "policy": self.policy,
        }
        if self.mock_action:
            d["mockAction"] = self.mock_action
        if self.context:
            d["context"] = self.context
        return d


class _RuleFactory:
    @staticmethod
    def cel(rule_id: str, expr: str, message: Optional[str] = None) -> Dict[str, Any]:
        return {"id": rule_id, "kind": "cel", "class": "source", "expr": expr, "message": message}

    @staticmethod
    def consistency(rule_id: str, expr: str, message: Optional[str] = None) -> Dict[str, Any]:
        return {"id": rule_id, "kind": "cel", "class": "consistency", "expr": expr, "message": message}

    @staticmethod
    def authorization(rule_id: str, expr: str, message: Optional[str] = None) -> Dict[str, Any]:
        return {"id": rule_id, "kind": "authorization", "expr": expr, "message": message}

    @staticmethod
    def protected_facts(
        rule_id: str,
        field: str,
        tokens: str,
        forbid_extra: Optional[Iterable[str]] = None,
        message: Optional[str] = None,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {"field": field, "tokens": tokens}
        if forbid_extra:
            params["forbid_extra"] = list(forbid_extra)
        return {"id": rule_id, "kind": "protected_facts", "message": message, "params": params}


create_rule = _RuleFactory()


def create_policy(
    *,
    attempts: Optional[int] = None,
    timeout_ms: Optional[int] = None,
    budget_usd: Optional[float] = None,
    max_output_tokens: Optional[int] = None,
    mode: Optional[str] = None,
    fallback_model: Optional[str] = None,
    retry_on: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Policy in human units — USD and milliseconds, converted to wire units."""
    p: Dict[str, Any] = {}
    if attempts is not None:
        p["maxAttempts"] = attempts
    if timeout_ms is not None:
        p["maxDurationMs"] = timeout_ms
    if budget_usd is not None:
        if budget_usd < 0:
            raise ValueError(f"budget_usd must be >= 0, got {budget_usd}")
        p["maxCostMicrousd"] = round(budget_usd * 1_000_000)
    if max_output_tokens is not None:
        p["maxOutputTokens"] = max_output_tokens
    if mode is not None:
        p["budgetPolicy"] = mode
    if fallback_model is not None:
        p["fallbackModel"] = fallback_model
    if retry_on is not None:
        p["retryOn"] = retry_on
    return p


def create_contract(
    *,
    id: str,
    version: int,
    task: str,
    output_schema: Dict[str, Any],
    rules: Optional[List[Dict[str, Any]]] = None,
    policy: Optional[Union[Dict[str, Any], Dict[str, Any]]] = None,
    mock_action: Optional[str] = None,
    context: Optional[List[str]] = None,
) -> Contract:
    """Validate a contract locally so mistakes fail before they reach the server."""
    problems: List[str] = []
    if not id:
        problems.append("id is required")
    if not version or version < 1:
        problems.append("version must be >= 1")
    if not task:
        problems.append("task is required (tell the model what to do)")
    if not output_schema:
        problems.append("output_schema is required")

    seen = set()
    for r in rules or []:
        rid = r.get("id")
        if not rid:
            problems.append("every rule needs an id")
        elif rid in seen:
            problems.append(f'duplicate rule id "{rid}"')
        seen.add(rid)
        kind = r.get("kind", "cel")
        if kind in ("cel", "authorization") and not r.get("expr"):
            problems.append(f'rule "{rid}" ({kind}) needs an expr')
        if kind == "protected_facts" and not isinstance((r.get("params") or {}).get("field"), str):
            problems.append(f'rule "{rid}" (protected_facts) needs params.field')
    if problems:
        raise ValueError(f"create_contract({id or '?'}): " + "; ".join(problems))

    return Contract(
        id=id, version=version, task=task, output_schema=output_schema,
        rules=list(rules or []), policy=dict(policy or {}),
        mock_action=mock_action, context=context,
    )


def step_key(run_id: str, step: Union[str, int]) -> str:
    """Stable idempotency key for one logical step of a workflow."""
    return f"run:{run_id}:step:{step}"


def format_usd(microusd: Optional[int]) -> str:
    return "—" if microusd is None else f"${microusd / 1_000_000:.6f}"


# --------------------------------------------------------------------- client

EXPLAIN = {
    "authorization_denied": "a permission rule failed; retrying cannot grant permission",
    "budget_exceeded": "the next attempt would have exceeded the budget, so it was never dispatched",
    "budget_policy_unknown": "the model's price is not known before dispatch, so a hard budget cannot be guaranteed",
    "source_inconsistent": "the facts contradict each other; retrying cannot resolve it",
    "rule_failed": "the answer never satisfied the contract within the attempt limit",
    "schema_invalid": "the answer was not valid JSON in the expected shape",
    "provider_transient": "the provider failed transiently and the retries were exhausted",
    "deadline_exceeded": "the run ran out of its time budget",
    "cancelled": "the run was cancelled by request",
}


class Ravaka:
    def __init__(
        self,
        base_url: str,
        api_key: Optional[str] = None,
        poll_interval_ms: int = 150,
        timeout_ms: int = 60_000,
        opener: Optional[Callable[..., Any]] = None,
    ):
        if not base_url:
            raise ValueError("base_url is required (e.g. http://localhost:8080)")
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.poll_interval_ms = poll_interval_ms
        self.timeout_ms = timeout_ms
        self._opener = opener or urllib.request.urlopen

    # -- transport

    def _request(self, method: str, path: str, body: Any = None, headers: Optional[Dict[str, str]] = None) -> Any:
        hdrs = {"Accept": "application/json"}
        if self.api_key:
            hdrs["Authorization"] = f"Bearer {self.api_key}"
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            hdrs["Content-Type"] = "application/json"
        hdrs.update(headers or {})
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=hdrs, method=method)
        try:
            with self._opener(req, timeout=120) as resp:
                raw = resp.read().decode() or "null"
                return json.loads(raw)
        except urllib.error.HTTPError as e:
            raw = e.read().decode(errors="replace")
            try:
                parsed = json.loads(raw)
            except Exception:
                parsed = raw
            err = (parsed or {}).get("error", {}) if isinstance(parsed, dict) else {}
            raise RavakaError(
                e.code, err.get("code", f"HTTP_{e.code}"), err.get("message", raw[:200]), parsed, err.get("hint")
            ) from None
        except urllib.error.URLError as e:
            raise RavakaError(
                0, "TRANSPORT", f"cannot reach {self.base_url}: {e.reason}", None,
                "is the server running? try: cd backend && go run ./cmd/server",
            ) from None

    # -- runs

    @staticmethod
    def _target(target: Union[Contract, str, Dict[str, Any]], params: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        if isinstance(target, Contract):
            body = {"contract_id": target.id, "contract_version": target.version}
        elif isinstance(target, str):
            body = {"contract_id": target, "contract_version": 1}
        else:
            body = {"contract_id": target["contract_id"], "contract_version": target.get("contract_version", 1)}
            if params is None:  # single-object form: {contract_id, input, trusted, ...}
                body.update({k: v for k, v in target.items() if k not in ("contract_id", "contract_version")})
                return body
        body.update(params or {})
        return body

    def create_run(
        self,
        target: Union[Contract, str, Dict[str, Any]],
        params: Optional[Dict[str, Any]] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        headers = {"Idempotency-Key": idempotency_key} if idempotency_key else None
        return self._request("POST", "/v1/runs", self._target(target, params), headers)

    def get_run(self, run_id: str) -> Dict[str, Any]:
        return self._request("GET", f"/v1/runs/{run_id}")

    def get_attempts(self, run_id: str) -> Dict[str, Any]:
        return self._request("GET", f"/v1/runs/{run_id}/attempts")

    def cancel_run(self, run_id: str) -> Dict[str, Any]:
        return self._request("POST", f"/v1/runs/{run_id}/cancel")

    def wait_for_run(
        self,
        run_id: str,
        timeout_ms: Optional[int] = None,
        poll_interval_ms: Optional[int] = None,
        on_attempt: Optional[Callable[[str, int], None]] = None,
    ) -> Dict[str, Any]:
        timeout_ms = timeout_ms or self.timeout_ms
        max_interval = poll_interval_ms or self.poll_interval_ms
        deadline = time.time() + timeout_ms / 1000
        run = self.get_run(run_id)
        last_attempts = run.get("attempt_count", 0)
        interval = min(50, max_interval)
        while run["status"] not in TERMINAL:
            if time.time() > deadline:
                raise RavakaTimeoutError(run_id, timeout_ms)
            time.sleep(interval / 1000)
            run = self.get_run(run_id)
            interval = min(round(interval * 1.6), max_interval)
            if on_attempt and run.get("attempt_count", 0) != last_attempts:
                last_attempts = run["attempt_count"]
                on_attempt(run_id, last_attempts)
        return run

    def run(
        self,
        target: Union[Contract, str, Dict[str, Any]],
        params: Optional[Dict[str, Any]] = None,
        idempotency_key: Optional[str] = None,
        timeout_ms: Optional[int] = None,
        on_attempt: Optional[Callable[[str, int], None]] = None,
    ) -> Dict[str, Any]:
        created = self.create_run(target, params, idempotency_key)
        if created["status"] in TERMINAL:
            return created
        return self.wait_for_run(created["id"], timeout_ms=timeout_ms, on_attempt=on_attempt)

    # -- contracts

    def create_contract(self, contract: Union[Contract, Dict[str, Any]]) -> Dict[str, Any]:
        body = contract.definition() if isinstance(contract, Contract) else contract
        return self._request("POST", "/v1/contracts", body)

    def get_contract(self, contract_id: str, version: int) -> Dict[str, Any]:
        return self._request("GET", f"/v1/contracts/{contract_id}/{version}")

    def list_contracts(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/contracts")

    # -- human-readable explanation

    def explain(self, run: Dict[str, Any]) -> str:
        if run.get("status") == "verified":
            n = run.get("attempt_count", 1)
            return (
                f"verified after {n} attempts (the earlier answer was rejected and corrected)"
                if n > 1
                else "verified on the first attempt"
            )
        f = run.get("failure") or {}
        rules = ", ".join(f.get("failed_rule_ids") or [])
        base = f"{run.get('status')}: {f.get('message', '')}" + (f" [{rules}]" if rules else "")
        why = EXPLAIN.get(f.get("code", ""))
        return f"{base} — {why}" if why else base


def create_client(base_url: str, **kwargs: Any) -> Ravaka:
    return Ravaka(base_url, **kwargs)


def create_receipt(run: Dict[str, Any], trace: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """One object to log: served models, reserved vs cost, failed rules."""
    attempts = (trace or {}).get("attempts", [])
    reserved = sum(a.get("reservation_microusd", 0) for a in attempts)
    usage = run.get("usage") or {}
    return {
        "run_id": run.get("id"),
        "status": run.get("status"),
        "attempts": run.get("attempt_count", 0),
        "served_models": [a.get("served_model") or "—" for a in attempts],
        "reserved_usd": format_usd(reserved),
        "cost_usd": format_usd(usage.get("cost_microusd")),
        "cost_status": usage.get("cost_status", "unknown"),
        "duration_ms": run.get("duration_ms"),
        "failed_rules": (run.get("failure") or {}).get("failed_rule_ids", []),
    }


__all__ = [
    "Ravaka",
    "RavakaError",
    "RavakaTimeoutError",
    "Contract",
    "create_client",
    "create_contract",
    "create_policy",
    "create_receipt",
    "create_rule",
    "format_usd",
    "step_key",
    "TERMINAL",
]
