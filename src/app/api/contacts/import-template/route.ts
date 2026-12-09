import { createContactTemplate } from '@/lib/contacts/contact-template';

export async function GET() {
  return new Response(await createContactTemplate(), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="bookizap-contact-import-sample.xlsx"',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
