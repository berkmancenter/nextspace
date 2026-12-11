import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PresentationHeader } from '../../components/PresentationHeader';

describe('PresentationHeader', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  const confirmExit = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Exit presentation view' }));
    await userEvent.click(screen.getByRole('button', { name: 'Go to participant view' }));
  };

  it('names the event and labels the screen as the presentation view', () => {
    render(<PresentationHeader eventName="Legal Telescopes" onExit={jest.fn().mockResolvedValue(true)} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Legal Telescopes' })).toBeInTheDocument();
    expect(screen.getByText('Presentation view')).toBeInTheDocument();
  });

  it('asks before leaving, and stays put on "Keep presenting"', async () => {
    const onExit = jest.fn().mockResolvedValue(true);
    render(<PresentationHeader eventName="Legal Telescopes" onExit={onExit} />);

    await userEvent.click(screen.getByRole('button', { name: 'Exit presentation view' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep presenting' }));

    expect(onExit).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Exit presentation view?' })).not.toBeInTheDocument();
    });
  });

  it('shows an error when navigation is blocked rather than leaving the dialog open with no feedback', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    render(<PresentationHeader eventName="Legal Telescopes" onExit={jest.fn().mockResolvedValue(false)} />);

    await confirmExit();

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open the participant view. Try again.");
    expect(consoleError).toHaveBeenCalledWith('Failed to leave the presentation view: navigation was blocked');
    consoleError.mockRestore();
  });

  it('shows an error when navigation fails', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <PresentationHeader
        eventName="Legal Telescopes"
        onExit={jest.fn().mockRejectedValue(new Error('navigation cancelled'))}
      />,
    );

    await confirmExit();

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open the participant view. Try again.");
    expect(consoleError).toHaveBeenCalledWith('Failed to leave the presentation view:', expect.any(Error));
    consoleError.mockRestore();
  });

  it('offers a light/dark toggle next to the exit button, dark by default', async () => {
    render(<PresentationHeader eventName="Legal Telescopes" onExit={jest.fn().mockResolvedValue(true)} />);

    expect(document.documentElement).toHaveAttribute('data-presenter-theme', 'dark');
    const toggle = screen.getByRole('button', { name: 'Switch to light mode' });
    expect(toggle.nextElementSibling).toBe(screen.getByRole('button', { name: 'Exit presentation view' }));

    await userEvent.click(toggle);

    expect(document.documentElement).toHaveAttribute('data-presenter-theme', 'light');
    expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toBeInTheDocument();
    expect(window.localStorage.getItem('nextspace-presenter-theme')).toBe('light');
  });

  it('removes the theme from the page when the presentation view closes', () => {
    const { unmount } = render(
      <PresentationHeader eventName="Legal Telescopes" onExit={jest.fn().mockResolvedValue(true)} />,
    );

    unmount();

    expect(document.documentElement).not.toHaveAttribute('data-presenter-theme');
  });

  describe('join QR code', () => {
    const participantUrl = 'https://example.com/assistant/?conversationId=conv-123';

    it('shows no QR toggle when there is no participant link', () => {
      render(<PresentationHeader eventName="Legal Telescopes" onExit={jest.fn().mockResolvedValue(true)} />);

      expect(screen.queryByRole('button', { name: /join qr code/i })).not.toBeInTheDocument();
    });

    it('shows the QR code by default when a participant link is present', async () => {
      render(
        <PresentationHeader
          eventName="Legal Telescopes"
          onExit={jest.fn().mockResolvedValue(true)}
          participantUrl={participantUrl}
        />,
      );

      expect(await screen.findByRole('img', { name: 'Scan to join as a participant' })).toBeInTheDocument();
      expect(screen.getByText('Scan to join')).toBeInTheDocument();
      const toggle = screen.getByRole('button', { name: 'Hide join QR code' });
      expect(toggle).toBeInTheDocument();
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
    });

    it('shows the participant short URL alongside the QR code when there is one', async () => {
      render(
        <PresentationHeader
          eventName="Legal Telescopes"
          onExit={jest.fn().mockResolvedValue(true)}
          participantUrl={participantUrl}
          participantShortUrl="https://short.link/abc123"
        />,
      );

      await screen.findByRole('img', { name: 'Scan to join as a participant' });
      expect(screen.getByText('https://short.link/abc123')).toBeInTheDocument();
    });

    it('shows no short URL text when the conversation has none', async () => {
      render(
        <PresentationHeader
          eventName="Legal Telescopes"
          onExit={jest.fn().mockResolvedValue(true)}
          participantUrl={participantUrl}
        />,
      );

      await screen.findByRole('img', { name: 'Scan to join as a participant' });
      expect(screen.queryByText(/short\.link/)).not.toBeInTheDocument();
    });

    it('hides the QR code on toggle click, and shows it again on a second click', async () => {
      render(
        <PresentationHeader
          eventName="Legal Telescopes"
          onExit={jest.fn().mockResolvedValue(true)}
          participantUrl={participantUrl}
        />,
      );

      await screen.findByRole('img', { name: 'Scan to join as a participant' });

      await userEvent.click(screen.getByRole('button', { name: 'Hide join QR code' }));
      await waitFor(() => {
        expect(screen.queryByRole('img', { name: 'Scan to join as a participant' })).not.toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: 'Show join QR code' })).toHaveAttribute('aria-expanded', 'false');

      await userEvent.click(screen.getByRole('button', { name: 'Show join QR code' }));
      expect(await screen.findByRole('img', { name: 'Scan to join as a participant' })).toBeInTheDocument();
    });

    it('stays open and still forwards the click when the theme toggle is clicked underneath it', async () => {
      render(
        <PresentationHeader
          eventName="Legal Telescopes"
          onExit={jest.fn().mockResolvedValue(true)}
          participantUrl={participantUrl}
        />,
      );

      await screen.findByRole('img', { name: 'Scan to join as a participant' });
      expect(document.documentElement).toHaveAttribute('data-presenter-theme', 'dark');

      // Popper has no backdrop/overlay at all (unlike Popover), so this was never actually at risk
      // of being swallowed — this just confirms it stays that way.
      await userEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));

      expect(document.documentElement).toHaveAttribute('data-presenter-theme', 'light');
      // ...and didn't also dismiss the QR code as a side effect.
      expect(screen.getByRole('img', { name: 'Scan to join as a participant' })).toBeInTheDocument();
    });

    it('lets focus (and typing) land on an input elsewhere on the page while the QR code is open', async () => {
      const user = userEvent.setup();
      render(
        <>
          <PresentationHeader
            eventName="Legal Telescopes"
            onExit={jest.fn().mockResolvedValue(true)}
            participantUrl={participantUrl}
          />
          <input aria-label="group chat message" />
        </>,
      );

      await screen.findByRole('img', { name: 'Scan to join as a participant' });

      const chatInput = screen.getByRole('textbox', { name: 'group chat message' });
      await user.click(chatInput);
      await user.type(chatInput, 'hello');

      // Popper has no focus trap — unlike Popover's Modal-based FocusTrap, nothing pulls focus
      // back here, so typing elsewhere just works.
      expect(chatInput).toHaveFocus();
      expect(chatInput).toHaveValue('hello');
    });
  });
});
