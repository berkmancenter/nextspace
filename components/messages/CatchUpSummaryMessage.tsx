import { FC } from 'react';
import { MessageProps, TranscriptPassageRef } from '../../types.internal';
import { components } from '../../types';
import { formatTimeRange } from '../../utils/catchUp';

type CatchUpSummary = components['schemas']['CatchUpSummary'];

const headingClassName = 'text-[11px] font-bold uppercase tracking-[0.08em] text-gray-600';

interface CatchUpSummaryMessageProps extends MessageProps {
  /** Leave out when the transcript can't show the summarized passages, which keeps the time range as plain text. */
  onShowInTranscript?: (passage: TranscriptPassageRef) => void;
}

export const CatchUpSummaryMessage: FC<CatchUpSummaryMessageProps> = ({ message, onShowInTranscript }) => {
  const { chunkIds, passage, earlierSpeech, inShort, whatTheyCovered, comingUp } = message.body as CatchUpSummary;
  const timeRange = formatTimeRange(new Date(passage.start), new Date(passage.end));

  return (
    <div style={{ width: '85%' }}>
      <div className="flex flex-col gap-4 rounded-xl border border-[#A5B4FC] bg-white p-5 text-gray-900">
        {(timeRange || earlierSpeech) && (
          <div className="flex flex-col items-start gap-2">
            {timeRange &&
              (onShowInTranscript ? (
                <button
                  type="button"
                  onClick={() => onShowInTranscript({ chunkIds })}
                  className="min-h-6 rounded-full bg-[#EEF0FF] px-3 py-1 text-xs font-semibold text-[#4845D2] hover:bg-[#E0E7FF] hover:underline"
                >
                  {timeRange} · Show in transcript
                </button>
              ) : (
                <p className="rounded-full bg-[#EEF0FF] px-3 py-1 text-xs font-semibold text-[#4845D2]">{timeRange}</p>
              ))}
            {earlierSpeech && (
              <p className="text-xs text-gray-600">
                Nothing was said in the last 60 seconds, so this covers what was said just before.
              </p>
            )}
          </div>
        )}

        <section className="flex flex-col gap-1.5">
          <h3 className={headingClassName}>In short</h3>
          <p className="text-[15px] leading-relaxed">{inShort}</p>
        </section>

        {whatTheyCovered.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className={headingClassName}>What they covered</h3>
            <ul className="list-disc pl-5 flex flex-col gap-1.5 text-sm leading-normal">
              {whatTheyCovered.map((point, index) => (
                // The points never change after the bot posts them, and two can share the same text.
                <li key={index}>{point}</li>
              ))}
            </ul>
          </section>
        )}

        {comingUp && (
          <section className="flex flex-col gap-1.5">
            <h3 className={headingClassName}>Coming up</h3>
            <p className="text-sm leading-normal">{comingUp}</p>
          </section>
        )}
      </div>
    </div>
  );
};
