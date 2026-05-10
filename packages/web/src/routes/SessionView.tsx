import { useParams } from "@tanstack/react-router";
import { ChatScreen } from "../components/ChatScreen.js";

export function SessionView() {
  const { id } = useParams({ from: "/app/sessions/$id" });
  return <ChatScreen sessionId={id} />;
}
