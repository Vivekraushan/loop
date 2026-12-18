# Optional exclusive-content payment launch gate

18 Dec 2026. Public browsing and uploading remain free; creator-priced exclusive content is optional. **Do not turn on PAYMENTS_ENABLED** until staging/provider verification and production authorization are complete. No live transactions were made.

## Verified
- Production metadata, read-only: RLS is enabled and anon/authenticated have no direct write privilege on the eight purchase, entitlement, refund, payout, transaction, webhook and ledger tables reviewed. Payment preparation, order attachment, capture finalization and refund RPC execution is service-role only.
- Local Worker fixture test: disabled checkout/verification does not call payment provider; missing authentication, invalid signature, wrong amount and uncaptured payment fail; matching captured payment verifies; signed capture and refund events reach the intended RPCs, duplicate event ID does not repeat the route action. These are mocked Worker checks, not a provider integration or transactional DB test.

## Blocking items
- Capture function currently computes commission as an integer multiplication before division. With the observed 1000 basis points and UI max INR 1,000,000, values above about INR 21,474 can overflow a signed 32-bit integer. Change multiplication to bigint with a reviewed migration and test boundary values in staging before enabling payments. Do not lower a creator's price silently.
- Validate staging transaction idempotency under concurrent delivery, refund-first/out-of-order events, multiple orders for one video, and repurchase after complete refund. Webhook event-level deduplication alone is insufficient; verify business-level constraints and rollback behavior.
- Validate Razorpay test-mode checkout/cancellation/failure, captured payment and refund webhook deliveries, account activation and reconciliation. Creator payout readiness is separate; do not promise payouts until settlement and ledger checks pass.
- Verify checkout and entitlement access end-to-end in staging before live-mode keys or flags are changed. No real keys in test code.

Test: `node --test workers/api/tests/payment-readiness.test.mjs` (Node 24).
References: https://razorpay.com/docs/webhooks/ and https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/
