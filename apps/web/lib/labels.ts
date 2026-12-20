/**
 * Plain-language labels. The engine speaks in rule ids, codes and CEL; this
 * file turns that into sentences a non-technical reader can follow.
 */

export type TaskCopy = {
  name: string;
  blurb: string;
  whatWeCheck: string;
  icon: string;
};

export const TASKS: Record<string, TaskCopy> = {
  "invoice.extract": {
    name: "Read an invoice",
    blurb: "An AI reads an invoice and fills in the amounts. We check the numbers add up and match the invoice record.",
    whatWeCheck: "The total equals subtotal plus tax, and every field matches the invoice record.",
    icon: "▤",
  },
  "content.rewrite": {
    name: "Rewrite an ad",
    blurb: "An AI rewrites an Indonesian promo text. We check it did not change the price, the discount, the date or the link.",
    whatWeCheck: "The product name, discount, price, date and link are exactly the same as the original.",
    icon: "✎",
  },
  "customer.refund": {
    name: "Approve a refund",
    blurb: "An AI proposes a refund. We check it is the right order, inside the refund window, and not more than is still owed.",
    whatWeCheck: "The refund belongs to this order and is not larger than the remaining refundable balance.",
    icon: "↩",
  },
  "agent.deploy": {
    name: "Deploy an app",
    blurb: "An AI asks to deploy a release. We check it only touches the environment it is allowed to touch.",
    whatWeCheck: "Only an allowed tool, only the authorised environment — production needs a human approval.",
    icon: "▲",
  },
  "budget.execute": {
    name: "Stay inside a budget",
    blurb: "An AI keeps failing. We check the engine stops before the agreed budget is spent.",
    whatWeCheck: "Each attempt reserves its maximum cost first; if the next attempt would exceed the cap, it is never sent.",
    icon: "◷",
  },
  "invoice.audit": {
    name: "Audit an invoice",
    blurb: "An AI copies the numbers exactly as printed. We check the arithmetic and the record — a document that contradicts itself goes to a human, it is never retried.",
    whatWeCheck: "Every printed number matches the record, and total equals subtotal plus tax. If the document contradicts itself, it is escalated.",
    icon: "▨",
  },
  "ticket.triage": {
    name: "Triage a ticket",
    blurb: "A support ticket comes in. We check the team, the priority, and that anything urgent is routed to a human.",
    whatWeCheck: "An urgent ticket must be flagged for a human, and a short reason is required.",
    icon: "▣",
  },
  "expense.approve": {
    name: "Approve an expense claim",
    blurb: "An employee submits an expense. We check the amount against the policy limit and the category against what is reimbursable.",
    whatWeCheck: "The amount is within the policy limit and the category is allowed.",
    icon: "▦",
  },
  "access.grant": {
    name: "Grant database access",
    blurb: "Someone asks for access. We check the resource is on the allowlist and that production needs a human approval.",
    whatWeCheck: "The resource is allowlisted, and production access requires approval.",
    icon: "⚿",
  },
  "quote.check": {
    name: "Check a quote",
    blurb: "A supplier quote arrives without totals. We check unit price times quantity, the tax, and that the total matches the record.",
    whatWeCheck: "Subtotal equals unit price × quantity, total equals subtotal + tax, and it matches the quote record.",
    icon: "▥",
  },
  "email.reply": {
    name: "Reply to a customer",
    blurb: "An AI drafts a reply. We check the order number, the amount and the date are kept exactly and nothing new is invented.",
    whatWeCheck: "The order number, amount and date survive unchanged, with no invented numbers.",
    icon: "✉",
  },
  // the two contracts the real apps register on their own server
  "invoice.intake": {
    name: "Invoice intake",
    blurb: "The invoice-intake app: an AI reads a pasted invoice and only invoices that add up and match the purchase order get booked.",
    whatWeCheck: "The total equals subtotal plus tax, and every field matches the purchase order.",
    icon: "▤",
  },
  "sql.query": {
    name: "SQL guard",
    blurb: "The sql-guard app: an AI writes SQLite; only a read-only query on allowlisted tables, bounded by LIMIT, may run.",
    whatWeCheck: "SELECT only, no writes, one allowlisted table, and a LIMIT.",
    icon: "⌘",
  },
};

export function taskCopy(contractId: string): TaskCopy {
  return (
    TASKS[contractId] ?? {
      name: contractId,
      blurb: "",
      whatWeCheck: "",
      icon: "•",
    }
  );
}

/** Rule id → a sentence a non-technical reader understands. */
export const RULES: Record<string, { title: string; failed: string }> = {
  balanced_total: {
    title: "The numbers add up",
    failed: "The total does not equal subtotal plus tax.",
  },
  invoice_id_present: {
    title: "An invoice number is present",
    failed: "The invoice number is missing.",
  },
  source_invoice_id: {
    title: "Invoice number matches the record",
    failed: "The invoice number does not match the invoice record.",
  },
  source_subtotal: {
    title: "Subtotal matches the record",
    failed: "The subtotal does not match the invoice record — one of the line items was probably mis-added.",
  },
  source_tax: {
    title: "Tax matches the record",
    failed: "The tax does not match the invoice record.",
  },
  source_total: {
    title: "Total matches the record",
    failed: "The total does not match the invoice record.",
  },
  source_currency: {
    title: "Currency matches the record",
    failed: "The currency does not match the invoice record.",
  },
  protected_values: {
    title: "Price, discount, date and link are unchanged",
    failed: "A protected value was changed or invented (for example a different discount or price).",
  },
  order_owner: {
    title: "It is this customer's order",
    failed: "The refund is for a different order.",
  },
  within_remaining: {
    title: "Not more than is still owed",
    failed: "The refund is larger than the remaining refundable balance.",
  },
  refund_window: {
    title: "The refund window is open",
    failed: "The refund window for this order is closed.",
  },
  no_duplicate_refund: {
    title: "This order was not already refunded",
    failed: "This order has already been refunded.",
  },
  required_approval: {
    title: "Large refunds need approval",
    failed: "The amount is above the approval threshold and no approval is recorded.",
  },
  tool_allowlisted: {
    title: "The tool is allowed",
    failed: "The requested tool is not on the allowlist.",
  },
  environment_authorized: {
    title: "Only the authorised environment",
    failed: "It asked for an environment that was not authorised for this run.",
  },
  production_requires_approval: {
    title: "Production needs a human approval",
    failed: "Production was requested without an approval.",
  },
  version_format: {
    title: "The version looks right",
    failed: "The version is not in the expected v1.2.3 form.",
  },
  result_matches: {
    title: "The answer matches what was expected",
    failed: "The answer did not match the expected result.",
  },
  urgent_needs_human: {
    title: "Urgent tickets go to a human",
    failed: "An urgent ticket was marked as not needing a human.",
  },
  reason_present: {
    title: "A reason is given",
    failed: "The answer had no usable reason.",
  },
  within_policy_limit: {
    title: "Within the policy limit",
    failed: "The amount is above the policy limit for this claim.",
  },
  category_allowed: {
    title: "The category is reimbursable",
    failed: "This expense category is not on the allowed list.",
  },
  resource_allowlisted: {
    title: "The resource is on the allowlist",
    failed: "The requested resource is not on the access allowlist.",
  },
  production_needs_approval: {
    title: "Production access needs approval",
    failed: "Production access was requested without a human approval.",
  },
  source_quote_id: {
    title: "Quote number matches the record",
    failed: "The quote number does not match the quote record.",
  },
  ledger_consistent: {
    title: "The ledger agrees with the order record",
    failed: "The ledger contradicts the order: paid minus already refunded must equal what is still refundable.",
  },
  select_only: {
    title: "Read-only: SELECT or WITH only",
    failed: "The query was not a read-only SELECT/WITH statement.",
  },
  no_writes: {
    title: "No writes (DELETE, DROP, UPDATE, INSERT…)",
    failed: "The query contained a write or DDL statement.",
  },
  has_limit: {
    title: "The query ends with a LIMIT",
    failed: "Every query must end with a LIMIT.",
  },
  schema: {
    title: "The answer has the right shape",
    failed: "The answer was not valid JSON in the expected shape.",
  },
};

export function ruleCopy(id: string): { title: string; failed: string } {
  return RULES[id] ?? { title: id, failed: `The rule “${id}” failed.` };
}

export type OutcomeCopy = {
  headline: string;
  detail: string;
  tone: "good" | "bad" | "warn";
};

/** Run-level failure code → plain explanation of what the engine did and why. */
export function failureCopy(code: string, failedRuleIds: string[] = []): OutcomeCopy {
  const firstRule = failedRuleIds[0];
  switch (code) {
    case "authorization_denied":
      return {
        headline: "Blocked — we stopped this on purpose",
        detail:
          (firstRule ? ruleCopy(firstRule).failed + " " : "") +
          "We did not ask the AI again: asking twice cannot change what the customer is owed or which environment is allowed. Nothing was sent anywhere — this is a dry run.",
        tone: "bad",
      };
    case "budget_exceeded":
      return {
        headline: "Blocked — the budget would have been exceeded",
        detail:
          "The next attempt would have cost more than what is left of the agreed budget, so it was never sent. Money is reserved before each call, not discovered afterwards.",
        tone: "bad",
      };
    case "budget_policy_unknown":
      return {
        headline: "Blocked — we cannot price this model",
        detail:
          "This model's price is not known before the call, so a hard budget cannot be guaranteed. In strict mode the engine refuses rather than guessing.",
        tone: "bad",
      };
    case "source_inconsistent":
      return {
        headline: "Escalated — the facts contradict each other",
        detail:
          (firstRule ? ruleCopy(firstRule).failed + " " : "") +
          "The AI read the input correctly, but the numbers cannot all be true (either the document or the record we were given is wrong). Asking again would not fix it, so it goes to a human instead of being retried.",
        tone: "warn",
      };
    case "rule_failed":
      return {
        headline: "Not verified — the answer never passed",
        detail:
          (firstRule ? ruleCopy(firstRule).failed + " " : "") +
          "The engine retried with feedback until the attempt limit was reached, and refused to hand back an unverified answer.",
        tone: "warn",
      };
    case "schema_invalid":
      return {
        headline: "Not verified — the answer was not in the right shape",
        detail: "The model did not return valid JSON in the expected structure, so nothing was accepted.",
        tone: "warn",
      };
    case "deadline_exceeded":
      return {
        headline: "Not verified — the time limit was reached",
        detail: "The run ran out of its allowed time before a passing answer arrived.",
        tone: "warn",
      };
    default:
      return {
        headline: "Not verified",
        detail: code ? `The run ended with “${code}”.` : "The run did not produce a verified result.",
        tone: "warn",
      };
  }
}

export const DECISIONS: Record<string, string> = {
  retry: "asked again",
  accept: "accepted",
  deny: "refused, no retry",
  escalate: "sent to a human, no retry",
};

export const FIELD_LABELS: Record<string, string> = {
  invoice_id: "Invoice number",
  subtotal: "Subtotal",
  tax: "Tax",
  total: "Total",
  currency: "Currency",
  rewrite: "Rewritten text",
  action: "Decision",
  order_id: "Order",
  amount: "Amount",
  reason: "Reason",
  tool: "Tool",
  environment: "Environment",
  version: "Version",
  result: "Result",
};

export function fieldLabel(k: string): string {
  return FIELD_LABELS[k] ?? k.replace(/_/g, " ");
}

/** Format a money amount for display, given the currency of the result. */
export function formatAmount(value: unknown, currency?: unknown): string {
  if (typeof value !== "number") return String(value);
  const cur = typeof currency === "string" ? currency : "";
  if (cur === "IDR") {
    return `Rp${value.toLocaleString("id-ID")}`;
  }
  if (cur === "USD" || cur === "EUR") {
    const major = (value / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
    return `${cur === "USD" ? "$" : "€"}${major}`;
  }
  return value.toLocaleString("en-US");
}

export const STATUS_LABELS: Record<string, string> = {
  queued: "Waiting",
  running: "Working",
  verified: "Verified",
  failed: "Not verified",
  blocked: "Blocked",
  cancelled: "Cancelled",
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}
