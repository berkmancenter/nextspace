import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import { AskedPassages } from '../../components/AskedPassages';
import { AskedPassage, AskedPassagesProps } from '../../types.internal';
import { formatTime } from '../../utils/catchUp';
import { ConversationTypeProvider } from '../../context/ConversationTypeContext';

const strong: AskedPassage = {
  chunkId: 'c51',
  createdAt: '2025-10-17T13:51:00.000Z',
  text: 'The strong force acts between quarks which carry a different kind of charge called color charge.',
  count: 4,
  groupChat: 'posted',
};
const generations: AskedPassage = {
  chunkId: 'c50',
  createdAt: '2025-10-17T13:50:00.000Z',
  text: 'These familiar particles also have less familiar second and third generations.',
  count: 3,
  groupChat: 'hidden',
};
const weak: AskedPassage = {
  chunkId: 'c53',
  createdAt: '2025-10-17T13:53:00.000Z',
  text: 'The weak force interacts only with left-handed matter.',
  count: 2,
  groupChat: null,
};

const BAR_NAME = /Passages people asked Berkie about/;

const props = (overrides: Partial<AskedPassagesProps> = {}): AskedPassagesProps => ({
  conversationId: 'conversation-1',
  status: 'ready',
  passages: [strong, generations, weak],
  onRetry: jest.fn(),
  eventEnded: false,
  selectedChunkId: null,
  onSelect: jest.fn(),
  ...overrides,
});

const bar = () => screen.getByRole('button', { name: BAR_NAME });

describe('AskedPassages', () => {
  beforeEach(() => sessionStorage.clear());

  it('starts collapsed during the event, showing how many passages there are', () => {
    render(<AskedPassages {...props()} />);

    expect(screen.getByRole('region', { name: 'Passages people asked Berkie about' })).toBeInTheDocument();
    expect(bar()).toHaveAttribute('aria-expanded', 'false');
    expect(bar()).toHaveTextContent('3');
    expect(bar()).toHaveTextContent('Show');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('starts open after the event ends', () => {
    render(<AskedPassages {...props({ eventEnded: true })} />);

    expect(bar()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/The event has ended. These are the final counts/)).toBeInTheDocument();
  });

  it('opens a drawer that the bar controls, and closes it again', async () => {
    const user = userEvent.setup();
    render(<AskedPassages {...props()} />);

    await user.click(bar());

    expect(bar()).toHaveAttribute('aria-expanded', 'true');
    expect(bar()).toHaveTextContent('Hide');
    const list = screen.getByRole('list');
    expect(bar().getAttribute('aria-controls')).toBe(list.closest('[id]')!.id);
    expect(within(list).getAllByRole('button')).toHaveLength(3);

    await user.click(bar());

    expect(bar()).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the open or closed choice for the rest of the tab session', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<AskedPassages {...props()} />);
    await user.click(bar());
    unmount();

    render(<AskedPassages {...props()} />);

    expect(bar()).toHaveAttribute('aria-expanded', 'true');
  });

  it('closes on Escape and puts focus back on the bar', async () => {
    const user = userEvent.setup();
    render(<AskedPassages {...props()} />);
    await user.click(bar());
    await user.tab();

    await user.keyboard('{Escape}');

    expect(bar()).toHaveAttribute('aria-expanded', 'false');
    expect(bar()).toHaveFocus();
  });

  it('says "None yet" and explains when a passage shows up', async () => {
    const user = userEvent.setup();
    render(<AskedPassages {...props({ passages: [] })} />);

    expect(bar()).toHaveTextContent('None yet');
    await user.click(bar());

    expect(screen.getByText('Nothing here yet')).toBeInTheDocument();
    expect(
      screen.getByText(/When 2 or more people ask Berkie to unpack the same part of the talk, it shows up here/),
    ).toBeInTheDocument();
  });

  it('names each row with all of its text, including the full caption and its tag', async () => {
    const user = userEvent.setup();
    render(<AskedPassages {...props()} />);
    await user.click(bar());

    const rows = within(screen.getByRole('list')).getAllByRole('button');

    expect(rows[0]).toHaveAccessibleName(
      `${formatTime(new Date(strong.createdAt))}, 4 people asked, Explained in Group Chat, ${strong.text}`,
    );
    expect(rows[1]).toHaveAccessibleName(
      `${formatTime(new Date(generations.createdAt))}, 3 people asked, Group Chat post hidden, ${generations.text}`,
    );
    expect(rows[2]).toHaveAccessibleName(`${formatTime(new Date(weak.createdAt))}, 2 people asked, ${weak.text}`);
    expect(rows[0]).toHaveTextContent('Explained in Group Chat');
    expect(rows[1]).toHaveTextContent('Group Chat post hidden');
  });

  it('selects a row, and marks the selected one as showing in the transcript', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    const { rerender } = render(<AskedPassages {...props({ onSelect })} />);
    await user.click(bar());
    const row = within(screen.getByRole('list')).getAllByRole('button')[1];

    await user.click(row);

    expect(onSelect).toHaveBeenCalledWith(generations);
    rerender(<AskedPassages {...props({ onSelect, selectedChunkId: 'c50' })} />);
    expect(row).toHaveAttribute('aria-current', 'true');
    expect(row).toHaveTextContent('Showing in transcript');
    expect(row).toHaveFocus();
    expect(within(screen.getByRole('list')).getAllByRole('button')[0]).not.toHaveAttribute('aria-current');
  });

  it('marks a passage that joins while collapsed as new, until the drawer opens', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AskedPassages {...props({ passages: [strong] })} />);
    expect(bar()).not.toHaveTextContent('new');

    rerender(<AskedPassages {...props({ passages: [strong, weak] })} />);

    expect(bar()).toHaveTextContent('1 new');
    await user.click(bar());
    expect(bar()).not.toHaveTextContent('new');
    await user.click(bar());
    expect(bar()).not.toHaveTextContent('new');
  });

  it('does not count the starting list as new', () => {
    const { rerender } = render(<AskedPassages {...props({ status: 'loading', passages: [] })} />);

    rerender(<AskedPassages {...props({ passages: [strong, weak] })} />);

    expect(bar()).not.toHaveTextContent('new');
  });

  it('announces a passage joining the list, but not a count changing', () => {
    const { rerender } = render(<AskedPassages {...props({ passages: [strong] })} />);
    const announcer = screen.getByTestId('asked-passages-announcer');
    expect(announcer).toHaveAttribute('aria-live', 'polite');
    expect(announcer).toHaveTextContent('');

    rerender(<AskedPassages {...props({ passages: [{ ...strong, count: 5 }] })} />);
    expect(announcer).toHaveTextContent('');

    rerender(<AskedPassages {...props({ passages: [{ ...strong, count: 5 }, weak] })} />);
    expect(announcer).toHaveTextContent('A new passage was asked about by 2 people.');
  });

  it('says it is loading', () => {
    render(<AskedPassages {...props({ status: 'loading', passages: [] })} />);

    expect(bar()).toHaveTextContent('Loading…');
  });

  it('offers a separate Try again button beside the bar when loading fails', async () => {
    const user = userEvent.setup();
    const onRetry = jest.fn();
    render(<AskedPassages {...props({ status: 'failed', passages: [], onRetry })} />);

    expect(bar()).toHaveTextContent("Couldn't load the list.");
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(bar()).not.toContainElement(retry);

    await user.click(retry);

    expect(onRetry).toHaveBeenCalled();
  });

  it("uses the event's own name for the assistant", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ConversationTypeProvider initialBotName="Nova">
        <AskedPassages {...props()} />
      </ConversationTypeProvider>,
    );

    expect(screen.getByRole('region', { name: 'Passages people asked Nova about' })).toBeInTheDocument();
    const novaBar = screen.getByRole('button', { name: /Passages people asked Nova about/ });
    await user.click(novaBar);
    expect(screen.getByText(/2 or more people asked Nova to unpack/)).toBeInTheDocument();

    rerender(
      <ConversationTypeProvider initialBotName="Nova">
        <AskedPassages {...props({ passages: [] })} />
      </ConversationTypeProvider>,
    );
    expect(screen.getByText(/When 2 or more people ask Nova to unpack the same part of the talk/)).toBeInTheDocument();
    expect(screen.queryByText(/Berkie/)).not.toBeInTheDocument();
  });

  it('has no accessibility violations, open or closed', async () => {
    const user = userEvent.setup();
    const { container } = render(<AskedPassages {...props({ selectedChunkId: 'c51' })} />);
    expect(await axe(container)).toHaveNoViolations();

    await user.click(bar());

    expect(await axe(container)).toHaveNoViolations();
  });
});
