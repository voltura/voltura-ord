"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Maximize2, Minus, Plus, Star } from "lucide-react";
import { BONUSES, type BoardTile, type Placement, type Tile } from "@/lib/game";
import { boardDestination } from "@/lib/game-client";

export function tileLabel(tile:Tile,letter?:string){
  const face=letter || tile.letter || "◇";
  return `${face} ${tile.points} poäng${!tile.letter || ("blank" in tile && tile.blank)?", joker":""}`;
}
export function TileFace({tile,letter}:{tile:Tile;letter?:string}) {
  return <><span aria-hidden="true" className="tile-letter">{letter || tile.letter || <span className="blank-symbol">◇</span>}</span>{" "}<span aria-hidden="true" className="tile-points">{tile.points}</span></>;
}
type Props = {
  board: (BoardTile|null)[]; rack: Tile[]; placements: Placement[]; selected: string|null;
  last: number[]; errors: number[]; interactive: boolean; remaining?: number; demo?: boolean;
  onCell: (index:number)=>void; onRemove?: (index:number)=>void; onEscape?: ()=>void;
  onTilePointer: (event:PointerEvent,id:string)=>void;
};
type Point = { x:number; y:number };
const BONUS_NAMES = { DO:"Dubbelt ord", TO:"Trippelt ord", DB:"Dubbel bokstav", TB:"Trippel bokstav" } as const;
function midpoint(a:Point,b:Point) { return {x:(a.x+b.x)/2, y:(a.y+b.y)/2}; }
function distance(a:Point,b:Point) { return Math.hypot(a.x-b.x,a.y-b.y); }
function cellFor(target:EventTarget) { return target instanceof Element ? target.closest<HTMLElement>("[data-cell]") : null; }

export default function Board({board,rack,placements,selected,last,errors,interactive,onCell,onRemove,onEscape,onTilePointer,demo=false,remaining}:Props) {
  const viewport=useRef<HTMLDivElement>(null), [zoom,setZoom]=useState(1);
  const appliedZoom=useRef(1), focus=useRef(112), suppressed=useRef(false);
  const pointers=useRef(new Map<number,Point>());
  const gesture=useRef<{start:Point; scroll:Point; distance:number; zoom:number}|null>(null);
  const scrollAfterZoom=useRef<Point|null>(null);
  const cellAt=(index:number)=>viewport.current?.querySelector<HTMLElement>(`[data-cell="${index}"]`);
  const zoomAt=useCallback((value:number, point?:Point, base?:{start:Point;scroll:Point;zoom:number})=>{
    const el=viewport.current;
    if(!el)return;
    const rect=el.getBoundingClientRect();
    const anchor=point || {x:rect.left+el.clientWidth/2,y:rect.top+el.clientHeight/2};
    const origin=base?.start || anchor;
    const scroll=base?.scroll || {x:el.scrollLeft,y:el.scrollTop};
    const next=Math.max(1,Math.min(2.8,Math.round(value*100)/100));
    const scale=next/(base?.zoom || appliedZoom.current);
    const target={x:(scroll.x+origin.x-rect.left)*scale-(anchor.x-rect.left),y:(scroll.y+origin.y-rect.top)*scale-(anchor.y-rect.top)};
    if(next===appliedZoom.current){el.scrollTo(target.x,target.y);return;}
    scrollAfterZoom.current=target;setZoom(next);
  },[]);
  useLayoutEffect(()=>{
    appliedZoom.current=zoom;
    const scroll=scrollAfterZoom.current;if(scroll)viewport.current?.scrollTo(scroll.x,scroll.y);
    scrollAfterZoom.current=null;
  },[zoom]);
  useEffect(()=>{
    const el=viewport.current;if(!el || demo)return;
    function wheel(event:WheelEvent){
      if(!event.ctrlKey || !event.deltaY)return;
      event.preventDefault();
      zoomAt(appliedZoom.current+(event.deltaY>0?-.15:.15),{x:event.clientX,y:event.clientY});
    }
    function end(event:globalThis.PointerEvent){
      if(!pointers.current.delete(event.pointerId))return;
      const remaining=[...pointers.current.values()];
      gesture.current=remaining.length===1 ? {start:remaining[0],distance:0,zoom:appliedZoom.current,scroll:{x:el!.scrollLeft,y:el!.scrollTop}} : null;
    }
    const active=pointers.current;
    function cancel(){active.clear();gesture.current=null;suppressed.current=false;}
    el.addEventListener("wheel",wheel,{passive:false});
    window.addEventListener("pointerup",end);window.addEventListener("pointercancel",end);window.addEventListener("blur",cancel);
    return()=>{cancel();el.removeEventListener("wheel",wheel);window.removeEventListener("pointerup",end);window.removeEventListener("pointercancel",end);window.removeEventListener("blur",cancel);};
  },[demo,zoomAt]);
  function down(e:PointerEvent<HTMLDivElement>){
    if(demo || e.button!==0)return;
    const point={x:e.clientX,y:e.clientY}, el=e.currentTarget;
    pointers.current.set(e.pointerId,point);
    const [first,second]=pointers.current.values();
    if(second){
      gesture.current={start:midpoint(first,second),distance:distance(first,second),zoom,scroll:{x:el.scrollLeft,y:el.scrollTop}};
      suppressed.current=true;return;
    }
    suppressed.current=false;
    const draftId=cellFor(e.target)?.dataset.draft;
    if(draftId && interactive){gesture.current=null;onTilePointer(e,draftId);return;}
    gesture.current={start:point,distance:0,zoom,scroll:{x:el.scrollLeft,y:el.scrollTop}};
  }
  function move(e:PointerEvent<HTMLDivElement>){
    if(!pointers.current.has(e.pointerId))return;
    pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const g=gesture.current,el=e.currentTarget;if(!g)return;
    const [first,second]=pointers.current.values();
    if(second && g.distance>0){
      zoomAt(g.zoom*distance(first,second)/g.distance,midpoint(first,second),g);
    }else if(!second && zoom>1){
      const dx=first.x-g.start.x,dy=first.y-g.start.y;
      if(suppressed.current || Math.hypot(dx,dy)>7){
        el.scrollLeft=g.scroll.x-dx;el.scrollTop=g.scroll.y-dy;suppressed.current=true;
        if(!el.hasPointerCapture(e.pointerId))el.setPointerCapture(e.pointerId);
      }
    }
  }
  const staged=new Map(placements.map(p=>[p.index,p]));
  const tiles=new Map(rack.map(t=>[t.id,t]));
  return <div className={`board-section ${demo?"demo-board":""}`}>
    {!demo && <div className="board-toolbar"><span><i className="tiny-dot"/><span className="board-title">SPELPLANEN</span><span className="mobile-bag">{remaining} brickor kvar</span></span><div className="zoom-tools"><button aria-label="Zooma ut" disabled={zoom<=1} onClick={()=>zoomAt(zoom-.3)}><Minus size={15}/></button><span>{Math.round(zoom*100)}%</span><button aria-label="Zooma in" disabled={zoom>=2.8} onClick={()=>zoomAt(zoom+.3)}><Plus size={15}/></button><span className="toolbar-divider"/><button aria-label="Visa hela brädet" onClick={()=>zoomAt(1)}><Maximize2 size={15}/></button></div></div>}
    <div className={`board-viewport${zoom>1?" is-zoomed":""}`} ref={viewport} onPointerDown={down} onPointerMove={move}>
      <div className="board-surface" style={{width:`${zoom*100}%`}}>
        <div className="board-grid" role={demo?"img":"grid"} aria-label={demo?"Exempel på en spelplan med svenska ord":"Spelplan, 15 gånger 15 rutor"} aria-readonly={demo?undefined:!interactive}
          onClick={e=>{const cell=cellFor(e.target);if(interactive && cell && (e.detail===0 || !suppressed.current))onCell(Number(cell.dataset.cell));}}
          onFocus={e=>{const cell=cellFor(e.target);if(!cell)return;const index=Number(cell.dataset.cell);if(focus.current!==index){const prev=cellAt(focus.current);if(prev)prev.tabIndex=-1;cell.tabIndex=0;focus.current=index;}}}
          onKeyDown={e=>{
            const cell=cellFor(e.target);if(!cell)return;const index=Number(cell.dataset.cell);
            const next=boardDestination(index,e.key,e.ctrlKey || e.metaKey);
            if(next!==undefined){e.preventDefault();cellAt(next)?.focus();}
            else if(interactive && cell.dataset.draft && (e.key==="Delete" || e.key==="Backspace")){e.preventDefault();onRemove?.(index);}
            else if(e.key==="Escape")onEscape?.();
          }}>
          {Array.from({length:15},(_,row)=><div key={row} role={demo?undefined:"row"} aria-hidden={demo || undefined} style={{display:"contents"}}>
            {board.slice(row*15,row*15+15).map((placed,col)=>{
              const index=row*15+col,draft=staged.get(index),tile=draft?tiles.get(draft.tileId):placed,bonus=BONUSES[index];
              const chosen=Boolean(draft && draft.tileId===selected),invalid=errors.includes(index),recent=last.includes(index);
              const className=`board-cell ${tile?"filled":"bonus-"+bonus} ${draft?"draft":""} ${chosen?"selected":""} ${recent?"last-played":""} ${invalid?"invalid-cell":""}`;
              const face=tile?<TileFace tile={tile} letter={draft?.letter}/>:index===112?<Star className="center-star" size={22} fill="currentColor"/>:bonus?<span className="bonus-label">{bonus}</span>:null;
              if(demo)return <span key={index} className={className}>{face}</span>;
              const name=tile?tileLabel(tile,draft?.letter):bonus?`${bonus}, ${BONUS_NAMES[bonus]}`:"tom ruta";
              return <button key={index} type="button" role="gridcell" data-cell={index} data-draft={draft?.tileId}
                tabIndex={index===112?0:-1} className={className} aria-selected={draft?chosen:undefined} aria-invalid={invalid || undefined}
                aria-label={`${"ABCDEFGHIJKLMNO"[col]}${row+1}, ${name}${index===112?", mittrutan":""}${draft?", preliminär bricka":""}${recent?", senaste draget":""}`}>{face}</button>;
            })}
          </div>)}
        </div>
      </div>
    </div>
    <div className="board-legend">{Object.entries(BONUS_NAMES).map(([code,label])=><span key={code}><i className={`legend-swatch bonus-${code}`}>{code}</i>{label}</span>)}</div>
  </div>;
}
