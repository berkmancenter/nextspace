import { FC, useId, useState } from 'react';
import { People } from '@mui/icons-material';
import { useMediaQuery, useTheme } from '@mui/material';
import { PseudonymousMessage, UnpackExplanation } from '../../types.internal';
import { useBotName } from '../../context/ConversationTypeContext';
import { formatSaidAt } from '../../utils/unpackPassage';
import { ExpandableQuote, UnpackVisualFigure } from './UnpackExplanationMessage';
import { MediaLightbox } from '../MediaLightbox';

interface GroupChatUnpackCardProps {
  message: PseudonymousMessage;
  /** The visual message posted for this post, once it has arrived. */
  visual?: PseudonymousMessage;
}

export const groupChatMessageElementId = (messageId: string) => `group-chat-message-${messageId}`;

const headingClassName = 'm-0 text-[11px] font-bold uppercase tracking-[0.08em] text-[#4B5563]';

/**
 * Shows the server's footer only on the assistant's own posts. On a share, the message row above already names
 * the sharer, and the footer is only for chat platforms that show plain text.
 */
export const GroupChatUnpackCard: FC<GroupChatUnpackCardProps> = ({ message, visual }) => {
  const botName = useBotName();
  const { quote, passage, whatTheyreSaying, whyItMatters, askCount, footer, expectsVisual } =
    message.body as UnpackExplanation;
  const labelId = useId();
  const saidAtId = useId();
  const visualId = useId();
  const [visualOpen, setVisualOpen] = useState(false);
  const [fullSizeImage, setFullSizeImage] = useState<{ src: string; mimeType: string } | null>(null);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  return (
    <div className="flex w-full max-w-[560px] flex-col items-start gap-1.5">
      {askCount ? (
        <p
          id={labelId}
          className="m-0 flex items-center gap-[5px] rounded-full bg-[#DDD6FE] px-2.5 py-[3px] text-[11px] font-semibold text-[#312E81]"
        >
          <People sx={{ fontSize: 13 }} aria-hidden="true" />
          {askCount} people asked {botName} to unpack this
        </p>
      ) : (
        <p id={labelId} className="m-0 rounded-full bg-[#F1D2D6] px-2.5 py-[3px] text-[11px] font-semibold text-[#5B2330]">
          Shared {botName}&apos;s explanation
        </p>
      )}
      <article
        id={message.id ? groupChatMessageElementId(message.id) : undefined}
        tabIndex={-1}
        aria-labelledby={`${labelId} ${saidAtId}`}
        className="flex w-full flex-col gap-3.5 rounded-xl border border-[#A5B4FC] bg-white px-5 py-[18px] text-[#0B0D0E] focus:outline-none focus-visible:outline-2 focus-visible:outline-[#4845D2]"
      >
        <div className="flex flex-col gap-1.5 border-l-[3px] border-[#A5B4FC] py-0.5 pl-3">
          <p id={saidAtId} className="m-0 text-xs font-semibold text-[#3730A3]">
            Said at {formatSaidAt(passage.start)}
          </p>
          <ExpandableQuote
            quote={quote}
            as="blockquote"
            className="m-0 text-[15px] italic leading-normal text-[#374151]"
            toggleClassName="text-[#3730A3]"
          />
        </div>

        <section className="flex flex-col gap-1.5">
          <h3 className={headingClassName}>In plain words</h3>
          <p className="m-0 text-[15px] leading-[1.55]">{whatTheyreSaying}</p>
        </section>

        {expectsVisual && (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              aria-expanded={visualOpen}
              aria-controls={visualId}
              onClick={() => setVisualOpen((wasOpen) => !wasOpen)}
              className="min-h-6 self-start rounded-lg border border-[#C7D2FE] bg-[#F5F3FF] px-3 py-1.5 text-sm font-semibold text-[#312E81] hover:bg-[#EDE9FE]"
            >
              See a visual
            </button>
            <div id={visualId}>
              {visualOpen && (
                <UnpackVisualFigure
                  visual={visual}
                  cardPostedAt={message.createdAt}
                  onImageClick={(src, mimeType) => setFullSizeImage({ src, mimeType })}
                />
              )}
            </div>
            <MediaLightbox
              open={!!fullSizeImage}
              onClose={() => setFullSizeImage(null)}
              mediaType="image"
              mediaSrc={fullSizeImage?.src ?? ''}
              mimeType={fullSizeImage?.mimeType}
              isMobile={isMobile}
            />
          </div>
        )}

        <section className="flex flex-col gap-1.5">
          <h3 className={headingClassName}>Why it matters here</h3>
          <p className="m-0 text-[15px] leading-[1.55]">{whyItMatters}</p>
        </section>

        {!!askCount && !!footer && (
          <p className="m-0 border-t border-[#EDE9FE] pt-2.5 text-xs leading-[1.45] text-[#6B7280]">{footer}</p>
        )}
      </article>
    </div>
  );
};
