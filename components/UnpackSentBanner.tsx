import { FC, useEffect, useRef } from 'react';
import { Close } from '@mui/icons-material';
import { useBotName } from '../context/ConversationTypeContext';
import { useAutoClose } from '../hooks/useAutoClose';
import { UnpackSent } from '../types.internal';
import { formatTime } from '../utils/catchUp';
import { UNPACK_CONFIRMATION_CLOSE_MS } from '../utils/unpackPassage';
import { AutoCloseBar } from './UnpackPanel';

interface UnpackSentBannerProps {
  sent: UnpackSent;
  onBackToTranscript: () => void;
  onDismiss: () => void;
}

export const UnpackSentBanner: FC<UnpackSentBannerProps> = ({ sent, onBackToTranscript, onDismiss }) => {
  const botName = useBotName();
  const bannerRef = useRef<HTMLDivElement>(null);
  const { remainingFraction, pauseHandlers } = useAutoClose(UNPACK_CONFIRMATION_CLOSE_MS, onDismiss);
  const pending = sent.status === 'pending';

  // The Send button lived in the transcript, which this tab replaced, so focus would otherwise fall to the page.
  useEffect(() => {
    bannerRef.current?.focus();
  }, []);

  return (
    <div
      ref={bannerRef}
      role="status"
      tabIndex={-1}
      className="mx-2 mt-2 flex flex-col gap-2 rounded-xl border border-[#C7D2FE] bg-[#EEF0FF] px-4 py-3 text-[#1F2937] md:mx-8"
      {...pauseHandlers}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="m-0 text-[15px] font-bold">
          {pending ? `${botName} is finishing your full description` : 'Full description sent here'}
        </p>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent text-[#4B5563] hover:bg-black/5"
        >
          <Close fontSize="small" aria-hidden="true" />
        </button>
      </div>
      <p className="m-0 text-sm">
        {pending && 'It will appear here. '}
        {sent.saidAt && `From the ${formatTime(new Date(sent.saidAt))} passage. `}
        <button
          type="button"
          onClick={onBackToTranscript}
          className="border-0 bg-transparent p-0 font-semibold text-[#4845D2] underline"
        >
          Back to transcript
        </button>{' '}
        to unpack another.
      </p>
      <p className="m-0 text-xs text-[#4B5563]">This message closes in {UNPACK_CONFIRMATION_CLOSE_MS / 1000} seconds.</p>
      <AutoCloseBar remainingFraction={remainingFraction} />
    </div>
  );
};
