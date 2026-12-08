import { act, fireEvent, render, screen } from '@testing-library/react';
import { useAutoClose } from '../../hooks/useAutoClose';

const DURATION_MS = 10 * 1000;

function Confirmation({ onClose }: { onClose: () => void }) {
  const { remainingFraction, pauseHandlers } = useAutoClose(DURATION_MS, onClose);
  return (
    <div data-testid="confirmation" tabIndex={-1} {...pauseHandlers}>
      <span data-testid="remaining">{remainingFraction.toFixed(1)}</span>
      <button type="button">Close</button>
    </div>
  );
}

const advance = (ms: number) => act(() => jest.advanceTimersByTime(ms));

describe('useAutoClose', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('closes once the time is up, and not before', () => {
    const onClose = jest.fn();
    render(<Confirmation onClose={onClose} />);

    advance(DURATION_MS - 500);
    expect(onClose).not.toHaveBeenCalled();

    advance(500);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('reports how much of the time is left, for the progress bar', () => {
    render(<Confirmation onClose={jest.fn()} />);
    expect(screen.getByTestId('remaining')).toHaveTextContent('1.0');

    advance(DURATION_MS / 2);

    expect(screen.getByTestId('remaining')).toHaveTextContent('0.5');
  });

  it('waits while the pointer is over it, then finishes the time that was left', () => {
    const onClose = jest.fn();
    render(<Confirmation onClose={onClose} />);
    advance(4000);

    fireEvent.pointerEnter(screen.getByTestId('confirmation'));
    advance(DURATION_MS * 2);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.pointerLeave(screen.getByTestId('confirmation'));
    advance(5900);
    expect(onClose).not.toHaveBeenCalled();
    advance(200);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('waits while keyboard focus is on one of its controls', () => {
    const onClose = jest.fn();
    render(<Confirmation onClose={onClose} />);

    act(() => screen.getByRole('button', { name: 'Close' }).focus());
    advance(DURATION_MS * 2);
    expect(onClose).not.toHaveBeenCalled();

    act(() => screen.getByRole('button', { name: 'Close' }).blur());
    advance(DURATION_MS);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps counting when focus is moved onto the confirmation itself to announce it', () => {
    const onClose = jest.fn();
    render(<Confirmation onClose={onClose} />);

    act(() => screen.getByTestId('confirmation').focus());
    advance(DURATION_MS);

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
