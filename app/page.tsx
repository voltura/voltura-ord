import GameApp from "@/components/game-app";

export default function Page() {
  return (
    <>
      <noscript>
        <style>{".app-shell { display: none }"}</style>
        <main className="recovery-page">
          <h1>Voltura Ord</h1>
          <p>Aktivera JavaScript i webbläsaren och ladda om sidan för att spela.</p>
        </main>
      </noscript>
      <GameApp />
    </>
  );
}
