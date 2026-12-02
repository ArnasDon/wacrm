// AG LABS: the assistant's own screen (Modo Assistente).
import { Suspense } from "react";
import { AssistantScreen } from "@/aglabs/components/assistant-screen";

export default function AssistentePage() {
  // useSearchParams (?painel=1) needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <AssistantScreen />
    </Suspense>
  );
}
