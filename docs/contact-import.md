# Contact spreadsheet imports

Contacts and broadcast audience uploads accept CSV and XLSX files. Older XLS files are not supported. Limits: 5 MB and 10,000 contact rows per file.

## Download the sample

Choose **Download sample XLSX** on the Contacts page, inside the contact import dialog, or in the broadcast spreadsheet audience step. Downloading the generic sample does not require permission to import or send. The sample contains example data only and is also served by GET /api/contacts/import-template.

Replace the example contacts before importing. Put contacts on the first worksheet; the sample's second worksheet contains instructions and is not imported.

## Separate country code and phone number

| country_code | phone | name |
| --- | --- | --- |
| +91 | 9876543210 | Example Contact |
| 1 | 2025550123 | Example US Contact |

Both +91 and 91 are accepted in country_code. Format country-code and phone cells as **Text** to preserve plus signs and leading digits. Keep the national phone number separate; do not repeat its country code. The importer combines these values into +919876543210 and +12025550123 respectively.

Alternatively omit country_code or leave it blank and enter the full international number, including its leading +, in phone. National numbers without an explicit country code are not guessed or defaulted to India. Conflicting country-code/full-number combinations are rejected.

Supported phone-column aliases include phone, phone_number, mobile, and mobile_number. Spaces in headings are accepted, for example Country Code and Phone Number.

Optional columns: name, email, company, tags. Separate multiple tag names with semicolons (or quote comma-separated tags in CSV).

## Safety and permissions

Existing import/send permissions remain unchanged. Invalid and duplicate numbers use the existing skip/report behavior. Corrupt or oversized files show an error and cannot reuse a previous file's rows. XLSX parsing happens locally in the browser; the sample download contains no workspace data or credentials.
