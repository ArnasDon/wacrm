"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useAssistant } from "@/aglabs/assistant/context";
import { AiConnect } from "@/aglabs/components/ai-connect";
import { AssistantAvatar, AVATAR_HERO_SIZE } from "@/aglabs/components/assistant-avatar";

export default function TomAiConnectionPage() {
  const { accountId, canEditSettings } = useAuth();
  const { profile } = useAssistant();
  const router = useRouter();

  return (
    <section className="mx-auto flex w-full max-w-xl flex-col gap-6 py-6 sm:py-10">
      <Link href="/assistente" className="flex w-fit items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Voltar para {profile.name}
      </Link>
      <div className="flex flex-col items-center gap-3 text-center">
        <AssistantAvatar size={AVATAR_HERO_SIZE} decorative />
        <h1 className="text-2xl font-semibold tracking-tight">Conectar a IA do {profile.name}</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          {canEditSettings
            ? "A conexão é a mesma do Atendimento. Configurá-la aqui não liga as respostas automáticas."
            : "Peça a um administrador para conectar a IA da empresa."}
        </p>
      </div>
      {canEditSettings && accountId && <AiConnect key={accountId} onDone={() => router.push("/inicio")} />}
    </section>
  );
}
