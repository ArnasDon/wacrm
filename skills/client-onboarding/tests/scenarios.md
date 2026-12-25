# Client onboarding skill validation

These are simulated interview runs using fictional client material. They exercise extraction, gap questions, approval and final handoff. No WACRM records were created.

## Rich PDF

Source text — Cedar Paper sells notebooks to students. Its shop is Cedar House, Market Street, floor 1, shop 4, Nairobi, next to the library. Open Monday–Saturday 09:00–17:00. Delivery is within Nairobi at the customer's cost. M-Pesa till `0012345` is accepted. Notebook A costs KES 250. Returns within seven days. The PDF omits holiday hours, discounts and handoff rules.

Extracted facts include the address, hours, delivery rule, exact till string, product price and returns policy. `unsure` contains holiday hours, pricing rules and handoff. The interview asks only about those gaps. The client answers “Public holidays closed; fixed prices, no discounts; send complaints to the shared queue.”

Client check

- Holiday hours — closed on public holidays.
- Pricing — fixed prices, no discounts.
- Handoff — complaints to the shared queue.
- Business — Cedar Paper sells notebooks to students.
- Location — Cedar House, Market Street, floor 1, shop 4, Nairobi, next to the library.
- Hours — Monday–Saturday 09:00–17:00.
- Delivery — Nairobi only, customer pays.
- Payment — M-Pesa till `0012345`, admin-only.
- Never say — no unsupported delivery promises.

The client confirms each point and approves the added prohibition on unsupported delivery promises. The final prompt contains the business, address, hours, delivery, exact till, fixed pricing, prohibition and complaint handoff. Knowledge document `Products and returns` contains `Notebook A costs KES 250. Returns within seven days.` No other products or prices are added.

## Nothing supplied

Source — no documents. The initial JSON has unknown fields and `unsure` entries for each checklist group. The interview asks for business basics, locations, hours, delivery, payments, pricing, prohibited promises, handoff and any documents. Tone is inferred from the conversation.

Client answers — Lake Repair repairs bicycles for commuters. One shop at Lake House, Main Street, ground floor, shop 2, Kisumu, opposite the station. Tuesday–Saturday 10:00–18:00, closed holidays. No delivery. Cash at the shop only. Quotes depend on inspection; no fixed quotes or discounts. Never promise a completion time. Complaints go to the shared queue. No documents.

Client check

- Business — Lake Repair repairs bicycles for commuters.
- Location — Lake House, Main Street, ground floor, shop 2, Kisumu, opposite the station.
- Hours — Tuesday–Saturday 10:00–18:00, closed holidays.
- Delivery — unavailable.
- Payment — cash at the shop only, admin-only.
- Pricing — inspection required, no fixed quotes or discounts.
- Never say — do not promise completion times.
- Handoff — complaints to the shared queue.

The client confirms the points. Final `system_prompt` contains exactly the confirmed facts above and the handoff rule. The knowledge document list is empty. No payment number or price is invented.

## Two branches

Source — Harbor Tea sells tea to local households. West branch is Market Hall, River Road, floor 1, shop 8, Nairobi, beside the lift. East branch is Palm Plaza, Station Road, ground floor, shop 3, Mombasa, opposite the entrance. Both open Monday–Friday 08:00–17:00. Delivery is unavailable. Cash or M-Pesa till `0008123` at either branch. Fixed prices, no haggling. Handoff for complaints to the shared queue. Never promise stock.

The interview skips answered groups. Holiday hours are unclear and enter `unsure`. The client confirms both branches close on public holidays. No other facts are added.

Client check

- Holiday hours — both branches closed on public holidays.
- Business — Harbor Tea sells tea to local households.
- West — Market Hall, River Road, floor 1, shop 8, Nairobi, beside the lift.
- East — Palm Plaza, Station Road, ground floor, shop 3, Mombasa, opposite the entrance.
- Hours — Monday–Friday 08:00–17:00 at both branches.
- Delivery — unavailable.
- Payments — cash or M-Pesa till `0008123`, admin-only.
- Pricing — fixed, no haggling.
- Never say — do not promise stock.
- Handoff — complaints to the shared queue.

The client confirms. The final prompt includes both spoken addresses and instructs the bot to list West and East, wait for a choice, then give that branch's address. For “Where can I visit?” the intended reply is “We have West in Nairobi and East in Mombasa. Which branch would you like to visit?” The knowledge document list is empty.

## Review

All three simulations cover the checklist, skip known facts, put uncertainty first when present, and require confirmation before final output. Payment strings retain leading zeros. No application settings or records were changed. Actual model behavior and application enforcement require separate verification.
