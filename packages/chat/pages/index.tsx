export default function ChatPage() {
  return (
    <div className="flex h-dvh flex-col items-center justify-center bg-neutral-950 text-neutral-100">
      <div className="flex max-w-2xl flex-col items-center gap-4 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Chat</h1>
        <p className="text-neutral-400">
          Start a conversation with the agent.
        </p>
        <div className="mt-4 w-full max-w-md rounded-lg border border-neutral-800 bg-neutral-900 p-8 text-sm text-neutral-500">
          <div className="flex flex-col gap-3">
            <div className="rounded-lg bg-neutral-800 px-4 py-2 text-neutral-300">
              Hello! How can I help you today?
            </div>
            <div className="flex justify-end">
              <div className="rounded-lg bg-accent px-4 py-2 text-sm text-white">
                Type a message to begin&hellip;
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
