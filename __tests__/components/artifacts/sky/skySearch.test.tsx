import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { foldedConceptGraphFixture } from '../../../../content/conceptGraphFixture';
import { SkySearch } from '../../../../components/artifacts/sky/SkySearch';
import { buildScene } from '../../../../components/artifacts/sky/scene';

const scene = buildScene(foldedConceptGraphFixture);
const box = () => screen.getByRole('combobox', { name: 'Search concepts' });

function setup() {
  const onPick = jest.fn();
  const outer = jest.fn();
  render(
    <div onKeyDown={outer}>
      <SkySearch scene={scene} onPick={onPick} />
    </div>,
  );
  return { onPick, outer, user: userEvent.setup() };
}

describe('SkySearch combobox', () => {
  it('starts closed and opens a listbox of hits as the reader types', async () => {
    const { user } = setup();
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    await user.type(box(), 'trust');
    expect(box()).toHaveAttribute('aria-expanded', 'true');
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(0);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(box()).toHaveAttribute('aria-activedescendant', options[0].id);
  });

  it('says so when nothing matches, and Enter picks nothing', async () => {
    const { user, onPick } = setup();
    await user.type(box(), 'zzzzqq');
    expect(screen.getByText('No concept matches')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('reads a folded hit as "part of" its surface concept and picks it with its folded id', async () => {
    const { user, onPick } = setup();
    await user.type(box(), 'Reliability');
    expect(screen.getByRole('option')).toHaveTextContent('part of Trust');
    await user.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0][0]).toMatchObject({
      label: 'Reliability',
      survivorLabel: 'Trust',
      foldedId: 'f-reliability',
    });
    expect(box()).toHaveValue('');
    expect(box()).toHaveAttribute('aria-expanded', 'false');
  });

  it('arrows through the hits with wrap-around in both directions', async () => {
    const { user } = setup();
    await user.type(box(), 'e'); // several labels contain an "e"
    const n = screen.getAllByRole('option').length;
    expect(n).toBeGreaterThan(1);
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(screen.getAllByRole('option')[n - 1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('picks the arrowed-to hit with Enter', async () => {
    const { user, onPick } = setup();
    await user.type(box(), 'e');
    const second = screen.getAllByRole('option')[1].textContent ?? '';
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(second).toContain(onPick.mock.calls[0][0].label);
  });

  it('picks on mousedown, before the input blurs and closes the list', async () => {
    const { user, onPick } = setup();
    await user.type(box(), 'trust');
    fireEvent.mouseDown(screen.getAllByRole('option')[0]);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(box()).toHaveValue('');
  });

  it('Escape closes the list and clears the text without reaching the sky behind it', async () => {
    const { user, outer } = setup();
    await user.type(box(), 'trust');
    outer.mockClear();
    await user.keyboard('{Escape}');
    expect(box()).toHaveValue('');
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    expect(outer).not.toHaveBeenCalled();
  });

  it('lets an Escape through when there is nothing to close', async () => {
    const { user, outer } = setup();
    box().focus();
    outer.mockClear();
    await user.keyboard('{Escape}');
    expect(outer).toHaveBeenCalled();
  });

  it('closes the list on blur and reopens it on focus while the text is kept', async () => {
    const { user } = setup();
    await user.type(box(), 'trust');
    fireEvent.blur(box());
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.focus(box());
    expect(box()).toHaveAttribute('aria-expanded', 'true');
  });

  it('ignores arrow keys when there are no hits', async () => {
    const { user } = setup();
    await user.type(box(), 'zzzzqq');
    await user.keyboard('{ArrowDown}{ArrowUp}');
    expect(box()).not.toHaveAttribute('aria-activedescendant');
  });
});
