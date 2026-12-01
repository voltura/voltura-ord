import Link from "next/link";

export default function NotFound() {
  return (
    <main className="recovery-page">
      <h1>Sidan finns inte</h1>
      <p>Kontrollera länken eller gå till startsidan för att hitta dina matcher.</p>
      <Link href="/">Mina matcher</Link>
    </main>
  );
}
