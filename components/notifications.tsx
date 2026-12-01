"use client";
import { useSyncExternalStore } from "react";
import { Bell, Check, LoaderCircle } from "lucide-react";
import { checkNotifications, disableNotifications, enableNotifications, getInitialSnapshot, getNotificationSnapshot, observeNotifications } from "@/lib/notification-settings";

export default function Notifications({settings=false}: {settings?:boolean}) {
  const {status,busy,serverEnabled,error} = useSyncExternalStore(observeNotifications,getNotificationSnapshot,getInitialSnapshot);
  if (!settings && ["loading","unavailable","unsupported"].includes(status)) return null;
  return <section className="notification-control" aria-label="Notiser" aria-busy={busy}>
    {status === "loading" && <p role="status">Hämtar notisinställningar…</p>}
    {status === "enabled" && <p role="status" className="notification-enabled"><Check size={18} aria-hidden="true"/> Notiser är på</p>}
    {status === "install" && <p>Lägg till Voltura Ord på hemskärmen via webbläsarens delningsmeny. Öppna sedan appen där för att aktivera notiser.</p>}
    {status === "unsupported" && <p>Den här webbläsaren stöder inte notiser.</p>}
    {status === "unavailable" && <p>Notiser är tillfälligt otillgängliga.</p>}
    {status === "denied" && <p>Tillåt notiser för Voltura Ord i webbläsarens eller enhetens notisinställningar.</p>}
    {status === "ready" && <><p>Få en notis när din medspelare har spelat ett ord.</p>
      <button type="button" className="primary-button" disabled={busy} onClick={() => void enableNotifications()}>
        {busy ? <LoaderCircle aria-hidden="true" className="spin" size={20}/> : <Bell aria-hidden="true" size={20}/>} Aktivera notiser
      </button></>}
    {(status === "failed" || (settings && status === "unavailable")) && <button type="button" className="secondary-button" disabled={busy} onClick={() => void checkNotifications()}>Hämta notisinställningar igen</button>}
    {settings && serverEnabled && <button type="button" className="secondary-button" disabled={busy} onClick={() => void disableNotifications()}>Stäng av notiser på denna enhet</button>}
    {error && <p className="error-message" role="alert">{error}</p>}
  </section>;
}
