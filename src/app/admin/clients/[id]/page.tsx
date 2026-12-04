import { ClientDetail } from './client-detail';

export default async function AdminClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ClientDetail accountId={id} />;
}
