import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { PrinterStatusBanner } from './printer-status-banner';

/**
 * jsdom default `document.hidden` = false. Set ulang ke false di akhir test yang
 * memakainya supaya test berikutnya tidak ikut "disembunyikan".
 */
function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

const mockFetch = (response: unknown, status = 200) =>
  vi.fn(() => Promise.resolve(new Response(JSON.stringify(response), { status })));

const nowISO = () => new Date().toISOString();
const staleISO = () => new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(); // 2 hours ago

describe('<PrinterStatusBanner />', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders red "belum ada primary" banner when no agent flagged primary', async () => {
    global.fetch = mockFetch({
      agents: [
        {
          agent_label: 'HP A',
          last_seen_at: nowISO(),
          status: 'online',
          is_primary: false,
          display_state: 'online',
          online: true,
        },
      ],
    }) as unknown as typeof fetch;
    render(<PrinterStatusBanner />);
    await waitFor(() => {
      expect(screen.getByText(/belum ada primary agent/i)).toBeInTheDocument();
    });
  });

  it('renders nothing when primary online', async () => {
    global.fetch = mockFetch({
      agents: [
        {
          agent_label: 'HP A',
          last_seen_at: nowISO(),
          status: 'online',
          is_primary: true,
          display_state: 'online',
          online: true,
        },
      ],
    }) as unknown as typeof fetch;
    const { container } = render(<PrinterStatusBanner />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="printer-banner"]')).toBeNull();
    });
  });

  it('renders yellow banner with primary label when primary stale', async () => {
    global.fetch = mockFetch({
      agents: [
        {
          agent_label: 'HP A',
          last_seen_at: staleISO(),
          status: 'online',
          is_primary: true,
          display_state: 'stale',
          online: false,
        },
      ],
    }) as unknown as typeof fetch;
    render(<PrinterStatusBanner />);
    await waitFor(() => {
      expect(screen.getByText(/HP A/)).toBeInTheDocument();
      expect(screen.getByText(/di-background/i)).toBeInTheDocument();
    });
  });

  it('renders red "primary belum jalan" banner when primary offline', async () => {
    global.fetch = mockFetch({
      agents: [
        {
          agent_label: 'HP A',
          last_seen_at: nowISO(),
          status: 'offline',
          is_primary: true,
          display_state: 'offline',
          online: false,
        },
        {
          agent_label: 'HP B',
          last_seen_at: nowISO(),
          status: 'online',
          is_primary: false,
          display_state: 'online',
          online: true,
        },
      ],
    }) as unknown as typeof fetch;
    render(<PrinterStatusBanner />);
    await waitFor(() => {
      expect(screen.getByText(/HP A/)).toBeInTheDocument();
      expect(screen.getByText(/belum jalan/i)).toBeInTheDocument();
    });
  });

  it('renders red "belum ada primary" banner when agents list empty', async () => {
    global.fetch = mockFetch({ agents: [] }) as unknown as typeof fetch;
    const { container } = render(<PrinterStatusBanner />);
    await waitFor(() => {
      expect(screen.getByText(/belum ada primary agent/i)).toBeInTheDocument();
    });
    expect(container.querySelector('[data-testid="printer-banner"]')).not.toBeNull();
  });

  it('handles fetch error gracefully (renders nothing)', async () => {
    global.fetch = vi.fn(() => Promise.reject(new Error('network'))) as unknown as typeof fetch;
    const { container } = render(<PrinterStatusBanner />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="printer-banner"]')).toBeNull();
    });
  });

  it('berhenti polling saat tab disembunyikan, lalu tarik data + polling lagi saat terlihat', async () => {
    const fetchMock = mockFetch({ agents: [] });
    global.fetch = fetchMock as unknown as typeof fetch;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const view = render(<PrinterStatusBanner />);
    try {
      await act(async () => {});
      expect(fetchMock).toHaveBeenCalledTimes(1); // tarikan saat mount

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Tab tidak terlihat: timer berhenti, jadi tidak ada request ke Vercel.
      setDocumentHidden(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Terlihat lagi: tarik data langsung supaya status printer tidak basi.
      setDocumentHidden(false);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      // Unmount dulu: reset `document.hidden` setelah unmount tidak memicu
      // listener mana pun, jadi tidak ada state update di luar act().
      view.unmount();
      setDocumentHidden(false);
      vi.useRealTimers();
    }
  });
});
