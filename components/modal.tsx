"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export default function Modal({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null), backdropPress=useRef(false);
  const titleId=useId();
  useEffect(()=>{
    const dialog=ref.current;
    if(!dialog)return;
    const before=document.activeElement;
    dialog.showModal();
    return()=>{
      dialog.close();
      if(before instanceof HTMLElement && before.isConnected)before.focus({preventScroll:true});
    };
  },[]);
  function outside(dialog:HTMLDialogElement,x:number,y:number){
    const bounds=dialog.getBoundingClientRect();
    return x<bounds.left || x>bounds.right || y<bounds.top || y>bounds.bottom;
  }
  return <dialog ref={ref} className="modal" aria-labelledby={titleId}
    onCancel={e=>{e.preventDefault();onClose();}}
    onPointerDown={e=>{backdropPress.current=e.button===0 && e.target===e.currentTarget && outside(e.currentTarget,e.clientX,e.clientY);}}
    onPointerCancel={()=>{backdropPress.current=false;}}
    onClick={e=>{if(backdropPress.current && e.target===e.currentTarget && outside(e.currentTarget,e.clientX,e.clientY))onClose();backdropPress.current=false;}}>
    <div className="modal-content"><div className="modal-header"><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Stäng"><X size={22}/></button></div>{children}</div>
  </dialog>;
}
