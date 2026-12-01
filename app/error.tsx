"use client";

export default function GameErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="recovery-page">
      <h1>Spelet kunde inte visas</h1>
      <p>Prova att öppna vyn igen eller gå tillbaka till dina matcher.</p>
      <button className="primary-button" onClick={reset}>Försök igen</button>
      {/* Reset the client router as well when returning from a failed render at /. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/">Mina matcher</a>
    </main>
  );
}
