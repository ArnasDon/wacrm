# Universal CRM connector — validation status

| Capability | Status |
| --- | --- |
| Generic REST create/update URLs | Implemented |
| HTTP methods POST/PUT/PATCH | Implemented |
| Auth none/bearer/api_key/basic | Implemented |
| Custom headers + field mapping + static values | Implemented |
| Nested response ID path (`response_id_path`) | Implemented |
| Durable outbox + retries + lease | Implemented |
| Idempotency key per enquiry/op/destination | Implemented |
| SSRF guard (https / localhost mock only) | Implemented + unit tested |
| Account isolation via `account_id` | Implemented |
| Persistent `external_record_id` | Implemented |
| Mock CRM success in Danitha validation | **Runtime verified** (`mock_d1cf997f` / latest run) |
| Timeout / 429 / 5xx retry behaviour | Implemented in outbox processor (simulated paths pending deeper harness) |
| Returning contact → CRM update op | Implemented when `update_url` configured |
| Live third-party branded CRM | **Pending** customer destination |

Do not claim universal compatibility with every CRM until its interface is tested.
