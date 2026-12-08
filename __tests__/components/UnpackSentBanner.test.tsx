import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { UnpackSentBanner } from '../../components/UnpackSentBanner';
import { ConversationTypeProvider } from '../../context/ConversationTypeContext';
import { formatTime } from '../../utils/catchUp';
import { UnpackSent } from '../../types.internal';

const saidAt = '2025-10-17T13:51:00Z';
const passageTime = formatTime(new Date(saidAt));

const renderBanner = (sent: UnpackSent = { status: 'sent', saidAt }) => {
  const onBackToTranscript = jest.fn();
  const onDismiss = jest.fn();
  const view = render(
    <ConversationTypeProvider initialBotName="Berkie">
      <UnpackSentBanner sent={sent} onBackToTranscript={onBackToTranscript} onDismiss={onDismiss} />
    </ConversationTypeProvider>,
  );
  return { ...view, onBackToTranscript, onDismiss };
};

const normalized = (element: HTMLElement) => element.textContent?.replace(/\s/g, ' ');

describe('UnpackSentBanner', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('says the description arrived here, from which passage, and that it closes on its own', () => {
    renderBanner();

    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent('Full description sent here');
    expect(normalized(banner)).toContain(`From the ${passageTime.replace(/\s/g, ' ')} passage.`);
    expect(banner).toHaveTextContent('Back to transcript to unpack another.');
    expect(banner).toHaveTextContent('This message closes in 10 seconds.');
  });

  it('says Berkie is still finishing when the description is pending', () => {
    renderBanner({ status: 'pending', saidAt });

    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent('Berkie is finishing your full description');
    expect(banner).toHaveTextContent('It will appear here.');
  });

  it('leaves out the passage time when it is unknown', () => {
    renderBanner({ status: 'sent' });

    expect(screen.getByRole('status')).not.toHaveTextContent('From the');
  });

  it('moves focus to itself so a screen reader reads it', () => {
    renderBanner();

    expect(screen.getByRole('status')).toHaveFocus();
  });

  it('goes back to the transcript', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const { onBackToTranscript } = renderBanner();

    await user.click(screen.getByRole('button', { name: 'Back to transcript' }));

    expect(onBackToTranscript).toHaveBeenCalled();
  });

  it('can be dismissed', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const { onDismiss } = renderBanner();

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(onDismiss).toHaveBeenCalled();
  });

  it('dismisses itself after 10 seconds', () => {
    const { onDismiss } = renderBanner();

    act(() => jest.advanceTimersByTime(9900));
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(100));

    expect(onDismiss).toHaveBeenCalled();
  });

  it('waits while one of its buttons has focus', () => {
    const { onDismiss } = renderBanner();

    act(() => screen.getByRole('button', { name: 'Dismiss' }).focus());
    act(() => jest.advanceTimersByTime(20 * 1000));

    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    jest.useRealTimers();
    const { container } = renderBanner();

    expect(await axe(container)).toHaveNoViolations();
  });
});
