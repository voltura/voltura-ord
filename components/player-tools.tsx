"use client";
import { useRef, useState } from "react";
import { Check, Link2, LoaderCircle } from "lucide-react";
import Modal from "./modal";
import Notifications from "./notifications";
import { fetchJsonWithTimeout } from "@/lib/client-request";

export type SavedMatch={id:string;token:string;name:string;me?:number;invite?:string;opponent?:string;status?:"waiting"|"playing"|"finished";myTurn?:boolean};
export type Hub={matches:SavedMatch[];code:string|null;ownsCode?:boolean;signedIn:boolean;incoming:{id:string;name:string}[];outgoing:{id:string;status:string}|null};
export async function playerRequest<T>(data?: unknown, signal?: AbortSignal): Promise<T> {
  let result: {response:Response;value:{error?:string}|null};
  try {
    result = await fetchJsonWithTimeout<{error?:string}>("/api/player",{method:data ? "POST" : "GET",
      headers:data ? {"Content-Type":"application/json"} : undefined, body:data ? JSON.stringify(data) : undefined,
      cache:"no-store",signal});
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Kontakten med spelet avbröts. Kontrollera anslutningen och försök igen.");
  }
  const {response,value} = result;
  if (!response.ok || !value || typeof value !== "object" || Array.isArray(value)) throw new Error(value?.error || "Spelservern kunde inte svara. Försök igen om en liten stund.");
  return value as T;
}

export function clearPlayerStorage() {
  try {
    for (let i=localStorage.length-1;i>=0;i--) {
      const key = localStorage.key(i);
      if (key && (key === "voltura-ord-matches-v1" || key === "ord-creating" || /^ord-(?:draft|join|pending)-/.test(key))) {
        localStorage.removeItem(key);
      }
    }
  } catch { /* The server has already signed out, including in storage-restricted browsers. */ }
}

export default function PlayerTools({mode,hub,onClose,refresh}: {mode:"settings"|"connect";hub:Hub;onClose:()=>void;refresh:()=>Promise<void>}) {
  const [code,setCode] = useState(""), [name,setName] = useState("");
  const [busy,setBusy] = useState(false), lock = useRef(false);
  const [error,setError] = useState(""), [savedCode,setSavedCode] = useState("");
  const [requested,setRequested] = useState<string|null>(hub.outgoing?.status === "pending" ? hub.outgoing.id : null);
  const [optimistic,setOptimistic] = useState<string|null>(null), [dismissed,setDismissed] = useState<string|null>(null);
  const [refreshFailed,setRefreshFailed] = useState(false);
  async function reload() {
    try { await refresh(); setOptimistic(null); setRefreshFailed(false); }
    catch { setRefreshFailed(true); }
  }
  async function submit(op:"code"|"connect") {
    if (lock.current) return;
    if (op === "connect" && /[\p{Cc}\p{Cf}<>]/u.test(name.trim())) { setError("Använd ett namn utan styrtecken eller vinkelparenteser."); return; }
    lock.current = true; setBusy(true); setError("");
    try {
      if (op === "connect") {
        const {id} = await playerRequest<{id:string}>({op,code,name:name.trim()});
        setRequested(id); setOptimistic(id); setDismissed(null);
      } else {
        const chosen = await playerRequest<{code:string}>({op,code});
        setSavedCode(chosen.code);
      }
      await reload();
    } catch (error) { setError(error instanceof Error ? error.message : "Försök igen."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function logout() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try {
      await playerRequest({op:"logout"});
      clearPlayerStorage();
      location.replace("/signout-with-chatgpt?return_to=%2F");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Utloggningen kunde inte genomföras. Försök igen.");
      lock.current = false; setBusy(false);
    }
  }
  const current = optimistic && hub.outgoing?.id !== optimistic ? {id:optimistic,status:"pending"} : hub.outgoing;
  const showRequest = current && current.id !== dismissed;
  const approved = showRequest && current.status === "approved" && current.id === requested;
  const pending = showRequest && current.status === "pending";
  const fixedCode = hub.code || savedCode;
  const connect = mode === "connect";
  function codeInput(id: string) {
    return <input id={id} className="code-input" inputMode="numeric" autoComplete="off" pattern="[0-9]{4,8}" maxLength={8}
      value={code} disabled={busy} onChange={event => setCode(event.target.value.replace(/\D/g,""))}
      onPaste={event => {
        const input = event.currentTarget, start = input.selectionStart ?? code.length, end = input.selectionEnd ?? start;
        const digits = event.clipboardData.getData("text").replace(/\D/g,"").slice(0,8-code.length+end-start);
        event.preventDefault();
        if (digits) setCode(code.slice(0,start)+digits+code.slice(end));
      }} placeholder="Till exempel 1234" required/>;
  }
  return <Modal title={connect ? "Spela med kod" : "Konto och enheter"} onClose={onClose}>
    <div className="player-tools">
      {connect ? approved ? <div className="connection-success" role="status">
        <Check size={32} aria-hidden="true"/><h3>Nu är du ansluten!</h3><p>Din plats är sparad på den här enheten.</p>
        <button type="button" className="primary-button" onClick={onClose}>Visa mina matcher</button>
      </div> : pending ? <div className="connection-success" role="status">
        <LoaderCircle className="spin" size={28} aria-hidden="true"/><h3>Väntar på godkännande</h3>
        <p>Be din medspelare trycka på <strong>Släpp in</strong> i sin app.</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => {setDismissed(current.id);setRequested(null);setOptimistic(null);}}>Ange en annan kod</button>
      </div> : <form onSubmit={event => {event.preventDefault();void submit("connect");}}>
        <p>Ange koden du har fått. Nästa gång finns matchen här automatiskt.</p>
        <label htmlFor="connect-name">Ditt förnamn</label>
        <input id="connect-name" autoComplete="given-name" maxLength={24} value={name} disabled={busy} onChange={e => setName(e.target.value)} required/>
        <label htmlFor="connect-code">Spelkod</label>{codeInput("connect-code")}
        {showRequest && current.status === "rejected" && <p role="status">Din medspelare avböjde. Kontrollera koden tillsammans.</p>}
        {requested && !current && !busy && <p role="status">Förfrågan har gått ut. Ange koden igen.</p>}
        <button className="primary-button" disabled={busy || code.length<4 || !name.trim()}>
          {busy ? <LoaderCircle className="spin" size={20} aria-hidden="true"/> : <Link2 size={20} aria-hidden="true"/>} Anslut
        </button>
      </form> : <>
        <p>Din plats sparas automatiskt. Bokmärk startsidan för att hitta tillbaka.</p>
        <Notifications settings/>
        <section><h3>Er fasta spelkod</h3>
          {fixedCode ? <><div className="fixed-code">{fixedCode}</div>
            <p>{hub.ownsCode || savedCode ? "Ge koden till din medspelare, eller ange den på din andra enhet. Du godkänner anslutningen här." : "Det här är koden ni anslöt med. Din medspelare godkänner om du behöver ansluta en ny telefon."} Koden ändras inte mellan matcherna.</p>
          </> : <form onSubmit={event => {event.preventDefault();void submit("code");}}>
            <label htmlFor="choose-code">Välj 4–8 siffror som är lätta att minnas</label>{codeInput("choose-code")}
            <button className="primary-button" disabled={busy || code.length<4}>{busy && <LoaderCircle className="spin" size={20} aria-hidden="true"/>} Spara spelkoden</button>
          </form>}
        </section>
        <details><summary>Inloggning (valfritt)</summary><p>Logga in med samma ChatGPT-konto på dina enheter för att se dina matcher där.</p>
          {hub.signedIn ? <><p className="signed-in"><Check size={18} aria-hidden="true"/> Du är inloggad</p>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void logout()}>Logga ut på denna enhet</button></>
          : <a className="secondary-button" href="/signin-with-chatgpt?return_to=%2F%3Faccount%3D1" target="_top">Logga in med ChatGPT</a>}
        </details>
      </>}
      {refreshFailed && <p role="status">Ändringen är sparad. <button type="button" className="secondary-button" onClick={() => void reload()}>Uppdatera status</button></p>}
      {error && <p className="error-message" role="alert">{error}</p>}
    </div>
  </Modal>;
}
