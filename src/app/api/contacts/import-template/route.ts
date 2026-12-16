import { createContactTemplate } from '@/lib/contacts/contact-template';
import { PHONE_COUNTRIES } from '@/lib/contacts/phone-country';

export async function GET(request?: Request) {
  const country = request ? new URL(request.url).searchParams.get('countryCode') ?? '91' : '91';
  if (!PHONE_COUNTRIES.some(option => option.callingCode === country)) return new Response('Invalid country', { status: 400 });
  return new Response(await createContactTemplate(country), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="bookizap-contact-import-sample.xlsx"',
      'Cache-Control': 'no-store',
    },
  });
}
