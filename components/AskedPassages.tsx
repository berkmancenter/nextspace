import { ExpandLess, ExpandMore, People } from '@mui/icons-material';
import { KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { AskedPassage, AskedPassagesStatus } from '../types.internal';
import { formatTime } from '../utils/catchUp';
import { useBotName } from '../context/ConversationTypeContext';

const labelFor = (botName: string) => `Passages people asked ${botName} about`;
const liveExplainerFor = (botName: string) =>
  `Parts of the talk 2 or more people asked ${botName} to unpack, most asked first. Names are never shown. Select one to find it in the transcript.`;
const ENDED_EXPLAINER =
  'The event has ended. These are the final counts, most asked first. Names are never shown. Select one to find it in the transcript.';
const GROUP_CHAT_TAGS = { posted: 'Explained in Group Chat', hidden: 'Group Chat post hidden' } as const;

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4845D2]';

export interface AskedPassagesProps {
  conversationId: string;
  status: AskedPassagesStatus;
  /** Most asked first. */
  passages: AskedPassage[];
  onRetry: () => void;
  /** Decides whether the drawer starts open, until the moderator opens or closes it in this tab. */
  eventEnded: boolean;
  selectedChunkId: string | null;
  onSelect: (passage: AskedPassage) => void;
}

const storageKey = (conversationId: string) => `askedPassagesOpen:${conversationId}`;

function readStoredOpen(conversationId: string): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.sessionStorage.getItem(storageKey(conversationId));
    return stored === null ? null : stored === 'true';
  } catch (error) {
    console.warn('Could not read whether the asked-about passages were open:', error);
    return null;
  }
}

function storeOpen(conversationId: string, open: boolean) {
  try {
    window.sessionStorage.setItem(storageKey(conversationId), String(open));
  } catch (error) {
    console.warn('Could not remember whether the asked-about passages were open:', error);
  }
}

function PassageRow({
  passage,
  selected,
  onSelect,
}: {
  passage: AskedPassage;
  selected: boolean;
  onSelect: (passage: AskedPassage) => void;
}) {
  const time = formatTime(new Date(passage.createdAt));
  const asked = `${passage.count} people asked`;
  const tag = passage.groupChat ? GROUP_CHAT_TAGS[passage.groupChat] : null;
  // The caption is cut to 2 lines on screen, so the name carries all of it
  const name = [time, asked, tag, passage.text].filter(Boolean).join(', ');

  return (
    <li>
      <button
        type="button"
        aria-label={name}
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(passage)}
        className={`grid w-full min-h-14 cursor-pointer grid-cols-[66px_minmax(0,1fr)] items-center gap-2.5 rounded-lg border-0 px-2 py-2.5 text-left font-[inherit] lg:grid-cols-[76px_minmax(0,1fr)_auto] lg:gap-3.5 lg:pl-2.5 ${focusRing} ${
          selected ? 'bg-[#EDE9FE] shadow-[inset_3px_0_0_#4845D2]' : 'bg-transparent hover:bg-[#F5F3FF]'
        }`}
      >
        <span className="flex flex-col gap-0.5 whitespace-nowrap text-[13px] tabular-nums text-[#4B5563]">
          {time}
          {selected && (
            <span className="whitespace-normal text-[11px] font-semibold leading-tight text-[#4845D2]">
              Showing in transcript
            </span>
          )}
        </span>
        <span className="line-clamp-2 border-0 border-l-[3px] border-solid border-[#A5B4FC] pl-2.5 text-sm italic leading-[1.45] text-[#374151]">
          &ldquo;{passage.text}&rdquo;
        </span>
        <span className="col-start-2 flex flex-wrap items-center gap-1.5 lg:col-start-auto lg:flex-col lg:items-end lg:gap-1">
          <span className="whitespace-nowrap text-[13px] font-bold text-[#312E81]">{asked}</span>
          {tag && (
            <span
              className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                passage.groupChat === 'hidden' ? 'bg-[#FEF3C7] text-[#7E6017]' : 'bg-[#DDD6FE] text-[#312E81]'
              }`}
            >
              {tag}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** A bar pinned below the moderator feed that opens a drawer listing the passages several people asked the assistant about. */
export function AskedPassages({
  conversationId,
  status,
  passages,
  onRetry,
  eventEnded,
  selectedChunkId,
  onSelect,
}: AskedPassagesProps) {
  const botName = useBotName();
  const label = labelFor(botName);
  const drawerId = useId();
  const barRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(() => readStoredOpen(conversationId) ?? eventEnded);
  const [newCount, setNewCount] = useState(0);
  // Alternating a trailing space makes screen readers read the same sentence again
  const [announcement, setAnnouncement] = useState({ text: '', times: 0 });
  const seenRef = useRef<Set<string> | null>(null);
  const ready = status === 'ready';
  const drawerOpen = open && ready;

  useEffect(() => {
    if (!ready) return;
    if (!seenRef.current) {
      seenRef.current = new Set(passages.map(({ chunkId }) => chunkId));
      return;
    }
    const seen = seenRef.current;
    const joined = passages.filter(({ chunkId }) => !seen.has(chunkId));
    if (joined.length === 0) return;
    joined.forEach(({ chunkId }) => seen.add(chunkId));
    if (!open) setNewCount((count) => count + joined.length);
    const { count } = joined[joined.length - 1];
    setAnnouncement(({ times }) => ({ text: `A new passage was asked about by ${count} people.`, times: times + 1 }));
  }, [ready, passages, open]);

  const changeOpen = (next: boolean) => {
    setOpen(next);
    storeOpen(conversationId, next);
    if (next) setNewCount(0);
  };

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !drawerOpen) return;
    event.stopPropagation();
    changeOpen(false);
    barRef.current?.focus();
  };

  let summary;
  if (status === 'loading') summary = <span className="text-[13px] text-[#4B5563]">Loading…</span>;
  else if (status === 'failed') summary = <span className="text-[13px] text-[#4B5563]">Couldn&apos;t load the list.</span>;
  else if (passages.length === 0) summary = <span className="text-[13px] text-[#4B5563]">None yet</span>;
  else {
    summary = (
      <span className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-[#4845D2] px-[7px] text-xs font-bold text-white">
        {passages.length}
      </span>
    );
  }

  return (
    <section
      aria-label={label}
      onKeyDown={closeOnEscape}
      className="relative z-[1] flex max-h-[75%] flex-shrink-0 flex-col border-0 border-t border-solid border-[#E5E7EB] bg-white lg:max-h-[40%] lg:shadow-[0_-2px_8px_rgba(0,0,0,0.06)]"
    >
      <div className="flex flex-shrink-0 items-center pr-4">
        <button
          ref={barRef}
          type="button"
          aria-expanded={drawerOpen}
          aria-controls={drawerId}
          onClick={() => changeOpen(!open)}
          className={`flex h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 border-0 bg-transparent px-3.5 text-left font-[inherit] hover:bg-[#F5F3FF] lg:px-8 ${focusRing}`}
        >
          <People aria-hidden="true" sx={{ fontSize: 18, color: '#4845D2' }} />
          <span className="text-sm font-semibold text-[#0B0D0E]">
            <span className="sr-only lg:not-sr-only">{label}</span>
            <span aria-hidden="true" className="lg:hidden">
              Asked about
            </span>
          </span>
          {summary}
          {newCount > 0 && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5B21B6]">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#7C3AED]" />
              {newCount} new
            </span>
          )}
          {ready && (
            <span className="ml-auto flex items-center gap-1 text-[13px] font-semibold text-[#4845D2]">
              {open ? 'Hide' : 'Show'}
              {open ? (
                <ExpandMore aria-hidden="true" fontSize="small" />
              ) : (
                <ExpandLess aria-hidden="true" fontSize="small" />
              )}
            </span>
          )}
        </button>
        {status === 'failed' && (
          <button
            type="button"
            onClick={onRetry}
            className={`h-[30px] cursor-pointer rounded-full border border-solid border-[#C7D2FE] bg-[#EDE9FE] px-3 font-[inherit] text-[13px] font-semibold text-[#312E81] ${focusRing}`}
          >
            Try again
          </button>
        )}
      </div>
      <div
        id={drawerId}
        hidden={!drawerOpen}
        className={`${drawerOpen ? 'flex' : 'hidden'} min-h-0 flex-col motion-safe:animate-drawer-up`}
      >
        {passages.length === 0 ? (
          <div className="mx-3.5 mb-4 rounded-lg border border-dashed border-[#D1C4E9] px-4 py-3.5 text-sm leading-normal text-[#4B5563] lg:mx-8">
            <b className="mb-0.5 block font-semibold text-[#0B0D0E]">Nothing here yet</b>
            When 2 or more people ask {botName} to unpack the same part of the talk, it shows up here with how many asked.
            Names are never shown.
          </div>
        ) : (
          <>
            <p className="m-0 flex-shrink-0 px-3.5 pb-2 text-xs leading-[1.45] text-[#4B5563] lg:px-8 lg:pb-2.5">
              {eventEnded ? ENDED_EXPLAINER : liveExplainerFor(botName)}
            </p>
            <ul className="m-0 flex min-h-0 list-none flex-col gap-1 overflow-y-auto px-2 pb-2.5 lg:px-6 lg:pb-3">
              {passages.map((passage) => (
                <PassageRow
                  key={passage.chunkId}
                  passage={passage}
                  selected={passage.chunkId === selectedChunkId}
                  onSelect={onSelect}
                />
              ))}
            </ul>
          </>
        )}
      </div>
      <p data-testid="asked-passages-announcer" aria-live="polite" className="sr-only">
        {announcement.text}
        {announcement.times % 2 === 1 ? ' ' : ''}
      </p>
    </section>
  );
}
