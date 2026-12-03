import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ClusterSwitcher } from '@/layouts/ClusterSwitcher';

const options = [
  { slug: 'default', name: 'Default' },
  { slug: 'chennai', name: 'CHENNAI' },
];

describe('ClusterSwitcher', () => {
  it('opens a themed list in the sidebar, switches cluster and closes', async () => {
    const onChange = vi.fn();
    render(<ClusterSwitcher value="chennai" options={options} onChange={onChange} />);
    const toggle = screen.getByRole('button', { name: 'Cluster: CHENNAI. Change cluster' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list', { name: 'Clusters' })).toBeNull();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'CHENNAI' })).toHaveAttribute('aria-current', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Default' }));
    expect(onChange).toHaveBeenCalledWith('default');
    expect(screen.queryByRole('list', { name: 'Clusters' })).toBeNull();
  });

  it('closes on Esc and on a click outside without switching; re-picking the current one does nothing', async () => {
    const onChange = vi.fn();
    render(
      <>
        <ClusterSwitcher value="chennai" options={options} onChange={onChange} />
        <p>Outside</p>
      </>,
    );
    const toggle = screen.getByRole('button', { name: /Change cluster/ });
    await userEvent.click(toggle);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('list', { name: 'Clusters' })).toBeNull();
    await userEvent.click(toggle);
    await userEvent.click(screen.getByText('Outside'));
    expect(screen.queryByRole('list', { name: 'Clusters' })).toBeNull();
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole('button', { name: 'CHENNAI' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
