import { FC, useEffect, useRef } from 'react';
import { CheckCircle, Close } from '@mui/icons-material';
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
      className="flex shrink-0 flex-col gap-1.5 bg-[#EDE9FE] px-4 pt-3 text-[#374151] focus:outline-none"
      {...pauseHandlers}
    >
      <div className="flex items-center justify-between gap-2.5">
        <p className="m-0 flex items-center gap-2 text-sm font-bold text-[#312E81]">
          <CheckCircle sx={{ fontSize: 18, color: '#4845D2' }} aria-hidden="true" />
          {pending ? `${botName} is finishing your full description` : 'Full description sent here'}
        </p>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="-my-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-0 bg-transparent text-[#312E81] hover:bg-black/5"
        >
          <Close fontSize="small" aria-hidden="true" />
        </button>
      </div>
      <p className="m-0 text-[13px] leading-[1.4]">
        {pending && 'It will appear here. '}
        {sent.saidAt && `From the ${formatTime(new Date(sent.saidAt))} passage. `}
        <button
          type="button"
          onClick={onBackToTranscript}
          className="border-0 bg-transparent p-0 font-semibold text-[#4845D2] hover:underline"
        >
          Back to transcript
        </button>{' '}
        to unpack another.
      </p>
      <p className="m-0 pb-2.5 text-xs text-[#4B5563]">
        This message closes in {UNPACK_CONFIRMATION_CLOSE_MS / 1000} seconds.
      </p>
      <AutoCloseBar remainingFraction={remainingFraction} className="-mx-4 bg-[#DDD6FE]" />
    </div>
  );
};
