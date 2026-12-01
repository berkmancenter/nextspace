import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventsList, EventGraphState, NO_MAP } from '../../../components/artifacts/EventsList';
import { SeriesEvent } from '../../../utils/seriesEvents';
import { ConceptGraphPayload } from '../../../types.internal';

const ev = (n: number, extra: Partial<SeriesEvent> = {}): SeriesEvent => ({
  conversationId: `conv-${n}`,
  order: n,
  label: `Event ${n}`,
  date: `2026-0${n}-10T12:00:00.000Z`,
  artifactId: `art-${n}`,
  ...extra,
});

const payload: ConceptGraphPayload = {
  originPrompts: [],
  concepts: [
    { id: 'a', label: 'Autonomy' },
    { id: 'b', label: 'Oversight' },
  ],
  contributions: [{ id: 'k', kind: 'needs', concepts: ['a', 'b'], statement: 'A statement.' }],
};
const single: ConceptGraphPayload = { originPrompts: [], concepts: [{ id: 'a', label: 'Autonomy' }], contributions: [] };

describe('EventsList', () => {
  it('says so when the series has no events, and renders any header', () => {
    render(<EventsList events={[]} states={{}} onOpen={jest.fn()} header={<h2>Series</h2>} />);
    expect(screen.getByText('This series has no events yet.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Series' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Events' })).not.toBeInTheDocument();
  });

  it('lists each event with its concept count, singular and plural, and the loading default', () => {
    const states: Record<string, EventGraphState> = {
      'conv-1': { status: 'ready', payload },
      'conv-2': { status: 'ready', payload: single },
    };
    render(<EventsList events={[ev(1), ev(2), ev(3)]} states={states} onOpen={jest.fn()} />);
    const rows = within(screen.getByRole('list', { name: 'Events' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('2 concepts');
    expect(rows[1]).toHaveTextContent('1 concept');
    expect(rows[1]).not.toHaveTextContent('1 concepts');
    expect(rows[2]).toHaveTextContent(/Loading this event's map/);
  });

  it('puts "Event N" ahead of the date when an event has a title', () => {
    render(
      <EventsList events={[ev(2, { title: 'Opening night', label: 'Opening night' })]} states={{}} onOpen={jest.fn()} />,
    );
    expect(screen.getByText('Opening night')).toBeInTheDocument();
    expect(screen.getByText(/^Event 2 · /)).toBeInTheDocument();
  });

  it('shows an event with no artifact as a dashed, non-interactive "no map" row', () => {
    const onOpen = jest.fn();
    render(<EventsList events={[ev(1, { artifactId: undefined })]} states={{}} onOpen={onOpen} hrefFor={() => '/x'} />);
    expect(screen.getByText(NO_MAP)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows the error wording and keeps the row openable so the reader can retry', async () => {
    const onOpen = jest.fn();
    const e = ev(1);
    render(<EventsList events={[e]} states={{ 'conv-1': { status: 'error' } }} onOpen={onOpen} />);
    expect(screen.getByText(/Could not load this event's map/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith(e);
  });

  it('opens with the keyboard when it is a button', async () => {
    const onOpen = jest.fn();
    render(<EventsList events={[ev(1)]} states={{ 'conv-1': { status: 'ready', payload } }} onOpen={onOpen} />);
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  describe('as a deep link', () => {
    const hrefFor = (e: SeriesEvent) => `?view=events&event=${e.conversationId}`;
    const ready = { 'conv-1': { status: 'ready', payload } as EventGraphState };

    it('is a real anchor to the event and opens in place on a plain click', async () => {
      const onOpen = jest.fn();
      render(<EventsList events={[ev(1)]} states={ready} onOpen={onOpen} hrefFor={hrefFor} />);
      const link = screen.getByRole('link');
      expect(link).toHaveAttribute('href', '?view=events&event=conv-1');
      await userEvent.click(link);
      expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('leaves modified clicks to the browser so a new tab still works', () => {
      const onOpen = jest.fn();
      render(<EventsList events={[ev(1)]} states={ready} onOpen={onOpen} hrefFor={hrefFor} />);
      const link = screen.getByRole('link');
      for (const mod of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
        fireEvent.click(link, mod);
      }
      expect(onOpen).not.toHaveBeenCalled();
    });
  });
});
