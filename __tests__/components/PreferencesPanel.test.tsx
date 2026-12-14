import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PreferencesPanel } from '../../components/PreferencesPanel';

jest.mock('../../utils/SessionManager', () => ({
  __esModule: true,
  default: {
    get: () => ({
      getSessionInfo: () => ({ userId: 'user-123', username: 'TestUser' }),
    }),
  },
}));

jest.mock('../../utils', () => ({
  Api: { get: () => ({ getAccessToken: () => 'token' }) },
  RetrieveData: jest.fn(),
  SendData: jest.fn(),
}));

import { RetrieveData, SendData } from '../../utils';
const mockRetrieveData = RetrieveData as jest.Mock;
const mockSendData = SendData as jest.Mock;

const getSwitch = () => screen.getByRole('switch');

describe('PreferencesPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSendData.mockResolvedValue({});
  });

  describe('rendering', () => {
    it('renders the header with title and subtitle', () => {
      mockRetrieveData.mockResolvedValue({});
      render(<PreferencesPanel botName="Berkie" />);
      expect(screen.getByText('Your Preferences')).toBeInTheDocument();
      expect(screen.getByText('Settings in this browser only')).toBeInTheDocument();
    });

    it('renders botName in section heading and description', () => {
      mockRetrieveData.mockResolvedValue({});
      render(<PreferencesPanel botName="Aria" />);
      expect(screen.getByText('Aria Behavior')).toBeInTheDocument();
      expect(screen.getByText('How Aria helps you during the event')).toBeInTheDocument();
    });

    it('renders only the Visual Responses toggle, since the jargon filter was replaced by the Unpacker', () => {
      mockRetrieveData.mockResolvedValue({});
      render(<PreferencesPanel botName="Berkie" />);
      expect(screen.getByText('Visual Responses')).toBeInTheDocument();
      expect(screen.queryByText('Jargon Filter')).not.toBeInTheDocument();
      expect(screen.getAllByRole('switch')).toHaveLength(1);
    });

    it('renders toggles disabled while loading', () => {
      mockRetrieveData.mockResolvedValue(new Promise(() => {})); // never resolves
      render(<PreferencesPanel botName="Berkie" />);
      expect(getSwitch()).toBeDisabled();
    });
  });

  describe('loading preferences', () => {
    it('enables toggles after preferences load', async () => {
      mockRetrieveData.mockResolvedValue({});
      render(<PreferencesPanel botName="Berkie" />);
      await waitFor(() => expect(getSwitch()).not.toBeDisabled());
    });

    it('reflects saved preferences from the API', async () => {
      mockRetrieveData.mockResolvedValue({ visualResponse: true });
      render(<PreferencesPanel botName="Berkie" />);
      await waitFor(() => expect(getSwitch()).toBeChecked());
    });

    it('strips unknown fields like _id and the retired jargonClarification from the API response', async () => {
      mockRetrieveData.mockResolvedValue({ jargonClarification: true, visualResponse: false, _id: 'db-id-123' });
      const user = userEvent.setup();
      render(<PreferencesPanel botName="Berkie" />);
      await waitFor(() => expect(getSwitch()).not.toBeDisabled());

      await user.click(getSwitch());

      expect(mockSendData).toHaveBeenCalledWith(
        'users/user/user-123/preferences',
        { visualResponse: true },
        undefined,
        undefined,
        'PUT',
      );
    });

    it('defaults the toggle to off when API returns empty object', async () => {
      mockRetrieveData.mockResolvedValue({});
      render(<PreferencesPanel botName="Berkie" />);
      await waitFor(() => expect(getSwitch()).not.toBeChecked());
    });
  });

  describe('toggling preferences', () => {
    it('calls SendData with updated preferences when a toggle is clicked', async () => {
      const user = userEvent.setup();
      mockRetrieveData.mockResolvedValue({ visualResponse: false });
      render(<PreferencesPanel botName="Berkie" />);
      await waitFor(() => expect(getSwitch()).not.toBeDisabled());

      await user.click(getSwitch());

      expect(mockSendData).toHaveBeenCalledWith(
        'users/user/user-123/preferences',
        { visualResponse: true },
        undefined,
        undefined,
        'PUT',
      );
    });

    it('optimistically updates the toggle before API responds', async () => {
      const user = userEvent.setup();
      mockRetrieveData.mockResolvedValue({ visualResponse: false });
      mockSendData.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({}), 500)));
      render(<PreferencesPanel botName="Berkie" />);
      await waitFor(() => expect(getSwitch()).not.toBeDisabled());

      await user.click(getSwitch());
      expect(getSwitch()).toBeChecked();
    });
  });
});
