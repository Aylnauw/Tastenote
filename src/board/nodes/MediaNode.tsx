import { useContext, useState } from "react";
import { type Node, type NodeProps, useReactFlow } from "@xyflow/react";
import { AudioCard } from "../../audio/AudioCard";
import { fitAspect, stepAside } from "../../ingest/place";
import { PlaybackContext } from "../../video/PlaybackContext";
import { badgeText, frameOf, sameFrame } from "../../video/playback";
import { saveFrameFit, StillContext } from "../../video/stills";
import { Scrub, VideoLayer } from "../../video/VideoLayer";
import { siteOf } from "../../web/address";
import { titleOf } from "../../web/pageCard";
import { isLivePage } from "../../live/live";
import { LiveNode } from "../../live/LiveNode";
import { playerOf } from "../../web/sites";
import { SavedContext } from "../../web/saved";
import { ClaudeBadge } from "../ClaudeMark";
import { thumbSize } from "../geometry";
import { Icon } from "../icons";
import { captionMeta, linkTitle, showsOriginal } from "../inspector";
import { type Corner, resizeMediaFrom } from "../model/edit";
import { coverRect, pinTimeText } from "../model/pins";
import { kindName, PinMarks, WholeMarks } from "../pins/PinMarks";
import { PinContext } from "../pins/usePins";
import type { BoardNode, MediaData } from "../types";
import { Handles, ToolContext, useShowHandles } from "./Handles";

const CORNERS: Corner[] = ["tl", "tr", "bl", "br"];

export function MediaNode(props: NodeProps<Node<MediaData, "media">>) {
  return isLivePage(props.data) ? <LiveNode {...props} /> : <MediaCard {...props} />;
}

function MediaCard({ id, data, selected, draggable }: NodeProps<Node<MediaData, "media">>) {
  const [failed, setFailed] = useState(false);
  const { w, h } = thumbSize(data);
  // A YouTube card plays where it is. Its site is asked for nothing until Play is pressed.
  const [player, setPlayer] = useState(false);
  const embed = data.kind === "Link" && data.src && data.source ? playerOf(data.source) : null;
  const isLink = data.kind === "Link";
  const copying = !!data.copying;
  // A link without a picture is only its footer line: no grey box above it.
  const bare = isLink && !data.src && !copying;
  // A link with a picture of its page shows the page's title, its site and what has been saved of it.
  // Saved files show their marks also on a card that has no picture yet.
  const page = isLink && (!!data.src || !!data.saved) && !copying;
  // A sound card has its own body and line, takes no pins and keeps its shape.
  const audio = data.kind === "Audio";
  const hasScrub = !audio && !!selected && !!data.play && !data.missing && !copying;
  const cls = ["card", data.flip && !audio && "is-flip", data.gray && !audio && "is-gray", `kind-${data.kind.toLowerCase()}`, isLink ? "card-link" : "", bare ? "is-bare" : "", copying ? "is-copying" : "", selected ? "is-selected" : "", hasScrub ? "has-scrub" : ""]
    .filter(Boolean)
    .join(" ");
  const showHandles = useShowHandles(selected);
  const { setNodes, getNode, getZoom } = useReactFlow<BoardNode>();
  // Playback: the original video sits over the picture once the card is selected or was played.
  const { playingId, touched, toggle, seekTime } = useContext(PlaybackContext);
  const [shown, setShown] = useState({ t: 0, duration: 0, seen: false });
  const isPlaying = playingId === id;
  const tool = useContext(ToolContext);
  const pinning = tool === "pin";
  // With the pin tool every video shows its own frame, so the frame clicked is the frame pinned.
  const withVideo = !audio && !!data.play && !data.missing && !copying && (selected || pinning || touched.has(id));
  const pins = useContext(PinContext);
  const saved = useContext(SavedContext);
  const saveStill = useContext(StillContext);
  // Over Save frame the video shows its own frame, not the poster: what is saved must be what is seen.
  const [aiming, setAiming] = useState(false);
  // The picture's own pixel size: pins are shares of it, also where the box cuts it off.
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [videoSize, setVideoSize] = useState<{ w: number; h: number } | null>(null);
  const rect = coverRect({ w, h }, (withVideo && videoSize) || natural);
  const onPicture = (p: { t?: number }) => !bare && (p.t === undefined || (withVideo && shown.seen && sameFrame(p.t, shown.t)));
  const frame = data.video ? frameOf(shown.t, data.video.fps, data.video.frames) : 0;
  const progress = data.video ? frame / data.video.frames : shown.duration > 0 ? shown.t / shown.duration : 0;
  // Only with the pointer or the hand: with any other tool a press on the picture places something.
  const grab = saveStill && selected && withVideo && (tool === "select" || tool === "hand") ? saveFrameFit(w, data.video ? badgeText(data.video.frames, data.video.frames) : null) : null;
  const startResize = (e: React.PointerEvent<HTMLSpanElement>, corner: Corner) => {
    const node = getNode(id);
    if (!node || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const start = { x: node.position.x, y: node.position.y, tw: data.tw };
    const [x0, y0, zoom] = [e.clientX, e.clientY, getZoom()];
    const move = (ev: PointerEvent) => {
      const r = resizeMediaFrom(corner, start, data, { dx: (ev.clientX - x0) / zoom, dy: (ev.clientY - y0) / zoom }, bare);
      // A card resized by hand keeps its shape: it no longer waits to take its media's aspect.
      setNodes((ns) => ns.map((n) => {
        if (n.id !== id || n.type !== "media") return n;
        const { fit: _f, ...d } = n.data;
        return { ...n, position: r.position, data: { ...d, tw: r.tw } };
      }));
    };
    const el = e.currentTarget;
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  // On the first load a new card takes the picture's aspect (fitAspect). The picture's pixel size is
  // the source's only when it is the original; a Video/PSD/AI preview's size is not (useSourcePixels).
  // `px` lives in node data only: toFiles never writes it, so a save sees no change.
  const onLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    if (!w || !h) return;
    setNatural({ w, h });
    const own = showsOriginal(data);
    if (!data.fit && (!own || (data.px?.w === w && data.px?.h === h))) return;
    setNodes((ns) => ns.map((n) => {
      if (n.id !== id || n.type !== "media") return n;
      const fitted = stepAside(ns, n, fitAspect(n, w, h)) as typeof n;
      return own ? { ...fitted, data: { ...fitted.data, px: { w, h } } } : fitted;
    }));
  };
  return (
    <div className={cls}>
      <div className="card-body" style={bare ? { width: w } : undefined}>
        {audio && (
          <div style={{ width: w }}>
            <AudioCard id={id} name={data.name} play={data.play} missing={data.missing} copying={copying} onLength={(d) => setNodes((ns) => ns.map((n) => (n.id === id && n.type === "media" && n.data.duration !== d ? { ...n, data: { ...n.data, duration: d } } : n)))} />
          </div>
        )}
        {!bare && !audio && <div className={data.missing ? "thumb is-missing" : "thumb"} style={{ width: w, height: h, background: failed ? "var(--field)" : undefined }}>
          {copying ? <span className="copying-label">Copying</span> : data.missing ? <span className="missing-label">Missing</span> : !failed && <img src={data.src} alt="" draggable={false} onLoad={onLoad} onError={() => setFailed(true)} />}
          {withVideo && data.play && <VideoLayer id={id} play={data.play} poster={data.src} still={pinning || aiming} onTime={(t, duration) => setShown({ t, duration, seen: true })} onSize={(w, h) => setVideoSize({ w, h })} />}
          {embed && player && <iframe className="player nodrag nopan" src={embed} title={titleOf(data.mdText) ?? "YouTube"} allow="autoplay; encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation" />}
          {embed && (
            <button type="button" className={player ? "fno is-stop nodrag nopan" : "fno nodrag nopan"} aria-label={player ? "Stop the video" : "Play the video"} onClick={(e) => { e.stopPropagation(); setPlayer(!player); }} onDoubleClick={(e) => e.stopPropagation()}>
              {player ? <Icon name="close" /> : <><Icon name="play" weight="fill" />Play</>}
            </button>
          )}
          {grab && (
            <button
              type="button"
              // A narrow card (a vertical video) has no room for both the frame counter and the words.
              className={grab === "icon" ? "grab is-small nodrag nopan" : "grab nodrag nopan"}
              aria-label="Save frame"
              title="Save the frame on screen as a picture card"
              onPointerEnter={() => setAiming(true)}
              onPointerLeave={() => setAiming(false)}
              onFocus={() => setAiming(true)}
              onBlur={() => setAiming(false)}
              onClick={(e) => { e.stopPropagation(); saveStill!(id); }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <Icon name="grab" />
              {grab === "full" && "Save frame"}
            </button>
          )}
          {data.video && (
            // The badge is the play button: it shows what a press does (pause while playing), like any player.
            <button
              type="button"
              className={isPlaying ? "fno is-playing nodrag nopan" : "fno nodrag nopan"}
              aria-label={isPlaying ? "Pause" : "Play"}
              title={isPlaying ? "Pause (Space)" : "Play (Space)"}
              disabled={!data.play || !!data.missing || copying}
              onClick={(e) => { e.stopPropagation(); toggle(id); }}
            >
              <Icon name={isPlaying ? "pause" : "play"} weight="fill" />
              {badgeText(frame, data.video.frames)}
            </button>
          )}
          {!data.video && data.frame && (
            <span className={data.playing ? "fno is-playing" : "fno"}>
              <Icon name={data.playing ? "pause" : "play"} weight="fill" />
              {data.frame}
            </span>
          )}
        </div>}
        {hasScrub && (
          <Scrub
            id={id}
            progress={progress}
            ticks={(data.pins ?? []).flatMap((p) => {
              const length = data.video?.duration ?? shown.duration;
              if (p.t === undefined || !(length > 0)) return [];
              return [{ id: p.id, at: p.t / length, kind: p.kind, label: `${kindName(p.kind)} at ${pinTimeText(p.t)}: ${p.text}`, on: pins.open?.node === id && pins.open.pin === p.id }];
            })}
            onTick={(pin) => {
              const t = data.pins?.find((p) => p.id === pin)?.t;
              if (t !== undefined) seekTime(id, t);
              pins.show(id, pin);
            }}
          />
        )}
        <div className={page ? "cap is-page" : "cap"} style={isLink && !page ? undefined : { width: w }}>
          <span className="cap-name">{page ? titleOf(data.mdText) ?? linkTitle(data) : isLink ? linkTitle(data) : data.name}</span>
          {!selected && <WholeMarks id={id} pins={data.pins} frames={!withVideo} />}
          {page ? (
            <span className="cap-site">
              <span>{siteOf(data.source ?? "")}</span>
              {data.saved?.pdf && <button type="button" className="nodrag nopan" title="Open the PDF in Preview" onClick={(e) => { e.stopPropagation(); saved.openPdf(data.saved!.pdf!); }} onDoubleClick={(e) => e.stopPropagation()}>PDF</button>}
              {data.saved?.md && <button type="button" className="nodrag nopan" title="Read the saved text" onClick={(e) => { e.stopPropagation(); saved.showText(id); }} onDoubleClick={(e) => e.stopPropagation()}>Text</button>}
            </span>
          ) : <span className="cap-meta">{captionMeta(data)}</span>}
        </div>
      </div>
      {/* Own corner handles on the image box: React Flow's node box would include the link footer. */}
      {selected && !copying && !audio && draggable !== false && (
        <div className={bare ? "resize-box is-bare" : "resize-box"} style={bare ? undefined : { width: w, height: h }}>
          {CORNERS.map((c) => (
            <span key={c} className={`h h-${c} nodrag nopan`} onPointerDown={(e) => startResize(e, c)} />
          ))}
        </div>
      )}
      {!copying && !audio && <PinMarks id={id} data={data} w={bare ? 0 : w} h={bare ? 0 : h} rect={rect} selected={!!selected} onPicture={onPicture} />}
      <ClaudeBadge mark={data.claude} selected={selected} />
      <Handles show={showHandles} />
    </div>
  );
}
