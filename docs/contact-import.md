# Contact spreadsheet imports

Contacts and broadcast audience uploads accept CSV and XLSX files. Older XLS files are not supported. Limits: 5 MB and 10,000 contact rows per file.

## Download the sample

Choose **Download sample XLSX** on the Contacts page, inside the contact import dialog, or in the broadcast spreadsheet audience step. Downloading the generic sample does not require permission to import or send. The sample contains example data only and is also served by GET /api/contacts/import-template.

Replace the example contacts before importing. Put contacts on the first worksheet; the sample's second worksheet contains instructions and is not imported.

## One phone column

| name | phone | email | location | tags |
| --- | --- | --- | --- | --- |
| Example Contact | 9876543210 | example@example.com | Mumbai | Sample |
| Example Contact 2 | 9876543211 | | | Sample |

The sample has no separate country-code column or leading +. Choose the phone country in the upload container (India by default), then download its sample and enter national phone numbers. Format phone cells as **Text**. Changing the upload country clears the file and preview; upload again. Existing full international numbers remain supported without adding a second prefix. The country list filter remains separate from the upload country.

Older files with country_code remain supported for compatibility. National numbers use the explicitly selected upload country. Conflicting country-code/full-number combinations in older files are rejected.

Supported phone-column aliases include phone, phone_number, mobile, and mobile_number. Spaces in headings are accepted, for example Country Code and Phone Number.

Column order: name, phone, email, location, tags. Only phone is required; email is optional. Older files with company remain supported. Separate multiple tag names with semicolons (or quote comma-separated tags in CSV).

Apply migration `071_contact_location.sql` before using the updated contact forms or imports. Location is stored separately from existing company data.

## Safety and permissions

Existing import/send permissions remain unchanged. Invalid and duplicate numbers use the existing skip/report behavior. Corrupt or oversized files show an error and cannot reuse a previous file's rows. XLSX parsing happens locally in the browser; the sample download contains no workspace data or credentials.
