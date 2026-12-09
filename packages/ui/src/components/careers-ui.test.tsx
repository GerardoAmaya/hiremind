import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrandMark, monogramOf } from './brand-mark';
import { BrandScope } from './brand-scope';
import { CategoryMark } from './category-mark';
import { CopyButton } from './copy-button';
import { FitSignal } from './fit-signal';
import { HudFrame } from './hud-frame';
import { Icon } from './icons';
import { LevelTicks } from './level-ticks';
import { ListInput } from './list-input';
import { MetaChip } from './meta-chip';
import { ProcessTrack } from './process-track';
import { SearchInput } from './search-input';
import { SignalLock } from './signal-lock';
import { SocialLinks } from './social-links';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('careers components', () => {
  it('LevelTicks lights the reached steps and always shows the level as text', () => {
    const { container } = render(<LevelTicks level={2} text="Mid" />);
    expect(screen.getByText('Mid')).toBeTruthy();
    expect(container.querySelectorAll('[data-on]')).toHaveLength(2);
  });

  it('Icon is decorative by default and named when given a label', () => {
    const { container } = render(
      <>
        <Icon name="check" />
        <Icon name="warning" label="Warning" />
      </>,
    );
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('img', { name: 'Warning' })).toBeTruthy();
  });

  it('ProcessTrack is an ordered list whose order is readable without the visuals', () => {
    render(
      <ProcessTrack
        label="Process"
        steps={[
          { id: 'a', title: 'Apply', detail: 'Send your CV', meta: '2 min' },
          { id: 'b', title: 'Talk', detail: 'Voice chat', meta: '20 min' },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Process' });
    expect(list.tagName).toBe('OL');
    expect(screen.getAllByRole('listitem')[1]?.textContent).toContain('2. Talk');
  });

  it('FitSignal exposes the stack match as a labelled meter', () => {
    render(
      <FitSignal
        matched={2}
        total={4}
        label="2 of 4"
        short="2/4"
        seniority="Match"
        seniorityTone="pass"
      />,
    );
    const meter = screen.getByRole('meter', { name: '2 of 4' });
    expect(meter.getAttribute('aria-valuenow')).toBe('50');
    expect(screen.getByText('Match')).toBeTruthy();
  });

  it('FitSignal omits the meter when the job has no stack', () => {
    render(
      <FitSignal
        matched={0}
        total={0}
        label="-"
        short="-"
        seniority="Match"
        seniorityTone="pass"
      />,
    );
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('CopyButton copies the evaluated value and announces the result', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(
      <CopyButton
        value={() => 'https://x.test/careers/acme'}
        label="Copy"
        copiedLabel="Copied"
        failedLabel="Failed"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe('Copied');
    });
    expect(writeText).toHaveBeenCalledWith('https://x.test/careers/acme');
  });

  it('CopyButton announces a failure when the clipboard is unavailable', async () => {
    vi.stubGlobal('navigator', {});
    render(<CopyButton value="x" label="Copy" copiedLabel="Copied" failedLabel="Failed" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe('Failed');
    });
  });

  it('server-rendered careers pieces carry no inline style attributes (strict CSP)', () => {
    const html = renderToStaticMarkup(
      <>
        <LevelTicks level={3} text="Senior" />
        <CategoryMark code="ENG" label="Engineering" />
        <Icon name="arrowUpRight" />
        <ProcessTrack label="P" steps={[{ id: 'a', title: 'A', detail: 'B', meta: 'C' }]} />
        <SignalLock />
        <FitSignal
          matched={1}
          total={2}
          label="1 of 2"
          short="1/2"
          seniority="Match"
          seniorityTone="pass"
        />
      </>,
    );
    expect(html).not.toMatch(/style=/);
  });
});

describe('careers polish components', () => {
  it('BrandMark shows the logo with the company name or a monogram without inline styles', () => {
    const withLogo = renderToStaticMarkup(
      <BrandMark name="Acme" src="/api/v1/careers/acme/logo?v=abcdefgh" size="lg" />,
    );
    expect(withLogo).toContain('alt="Acme"');
    expect(withLogo).toContain('loading="eager"');
    expect(withLogo).not.toContain('style=');
    render(<BrandMark name="  zeta labs" />);
    expect(screen.getByRole('img', { name: 'zeta labs' }).textContent).toBe('ZL');
    cleanup();
    const decorative = renderToStaticMarkup(<BrandMark name="Acme" src="/x.png" decorative />);
    expect(decorative).toContain('alt=""');
    expect(decorative).toContain('loading="lazy"');
  });

  it('MetaChip keeps the field name for screen readers', () => {
    render(
      <MetaChip icon="laptop" label="Work mode">
        Remote
      </MetaChip>,
    );
    expect(screen.getByText('Work mode:').className).toContain('sr-only');
    expect(screen.getByText('Remote')).toBeTruthy();
  });

  it('ListInput adds normalized items with Enter, flags invalid ones and removes items', () => {
    const onChange = vi.fn();
    const labels = {
      placeholder: 'Type',
      add: 'Add',
      remove: (item: string) => `Remove ${item}`,
      invalid: 'Too short',
      duplicate: 'Already there',
      full: 'Full',
    };
    const normalize = (raw: string) => (raw.trim().length >= 2 ? raw.trim() : null);
    const { rerender } = render(
      <ListInput
        id="perks"
        label="Benefits"
        values={['Remote']}
        onChange={onChange}
        normalize={normalize}
        max={2}
        labels={labels}
      />,
    );
    const input = screen.getByLabelText('Benefits', { selector: 'input' });
    fireEvent.change(input, { target: { value: 'x' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Too short')).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');

    // Repetido: se queda en el campo con aviso, no se descarta en silencio.
    fireEvent.change(input, { target: { value: 'Remote' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Already there')).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe('Remote');
    expect(input.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(input, { target: { value: '  Health  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(['Remote', 'Health']);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Remote' }));
    expect(onChange).toHaveBeenLastCalledWith([]);

    rerender(
      <ListInput
        id="perks"
        label="Benefits"
        values={['Remote', 'Health']}
        onChange={onChange}
        normalize={normalize}
        max={2}
        labels={labels}
      />,
    );
    // Lleno: solo lectura (no deshabilitado, para no perder el foco) y con el aviso.
    const full = screen.getByLabelText('Benefits', { selector: 'input' });
    expect(full.hasAttribute('disabled')).toBe(false);
    expect(full.hasAttribute('readonly')).toBe(true);
    expect(full.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Full')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Benefits' }).querySelectorAll('li')).toHaveLength(2);
  });

  it('ListInput keeps keyboard focus when removing items and when reaching the limit', () => {
    const labels = {
      placeholder: 'Type',
      add: 'Add',
      remove: (item: string) => `Remove ${item}`,
      invalid: 'Too short',
      duplicate: 'Already there',
      full: 'Full',
    };
    function Harness() {
      const [values, setValues] = useState<string[]>(['One', 'Two', 'Three']);
      return (
        <ListInput
          id="list"
          label="Items"
          values={values}
          onChange={setValues}
          normalize={(raw) => raw.trim() || null}
          max={4}
          labels={labels}
        />
      );
    }
    render(<Harness />);
    const removeButton = (item: string) => screen.getByRole('button', { name: `Remove ${item}` });

    // Quitar uno del medio: el foco pasa al siguiente.
    removeButton('Two').focus();
    fireEvent.click(removeButton('Two'));
    expect(document.activeElement).toBe(removeButton('Three'));
    // Quitar el último: el foco pasa al anterior.
    fireEvent.click(removeButton('Three'));
    expect(document.activeElement).toBe(removeButton('One'));
    // Quitar el único: el foco va al campo.
    fireEvent.click(removeButton('One'));
    const input = screen.getByLabelText('Items', { selector: 'input' });
    expect(document.activeElement).toBe(input);

    // Llegar al tope con el foco en el campo: sigue en el campo.
    for (const item of ['A', 'B', 'C', 'D']) {
      fireEvent.change(input, { target: { value: item } });
      fireEvent.keyDown(input, { key: 'Enter' });
    }
    expect(screen.getByRole('list', { name: 'Items' }).querySelectorAll('li')).toHaveLength(4);
    expect(document.activeElement).toBe(input);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('careers redesign components', () => {
  it('monogramOf takes two initials, Unicode-safe', () => {
    expect(monogramOf('TechTeam Solutions')).toBe('TS');
    expect(monogramOf('Acme')).toBe('AC');
    expect(monogramOf('  éxito  digital ')).toBe('ÉD');
    expect(monogramOf('🚀 Rocket')).toBe('🚀R');
    expect(monogramOf('𝒜lpha')).toBe('𝒜L');
    expect(monogramOf('(Grupo) Uno')).toBe('GU');
    expect(monogramOf('   ')).toBe('·');
  });

  it('BrandMark loads eagerly with priority and takes the brand tone in careers', () => {
    const eager = renderToStaticMarkup(<BrandMark name="Acme" src="/x.png" size="sm" priority />);
    expect(eager).toContain('loading="eager"');
    const brand = renderToStaticMarkup(<BrandMark name="TechTeam Solutions" tone="brand" />);
    expect(brand).toContain('text-brand-text');
    expect(brand).toContain('>TS<');
    expect(renderToStaticMarkup(<BrandMark name="Acme" />)).toContain('text-amber-text');
  });

  it('ProcessTrack keeps the readable order and arms the draw only when asked', () => {
    const steps = [
      { id: 'a', title: 'Apply', detail: 'Send your CV', meta: '2 min' },
      { id: 'b', title: 'Talk', detail: 'Voice chat', meta: '20 min' },
    ];
    const { rerender } = render(
      <ProcessTrack label="Process" steps={steps} orientation="horizontal" />,
    );
    const list = screen.getByRole('list', { name: 'Process' });
    expect(list.className).toContain('hm-process-track-h');
    expect(list.hasAttribute('data-reveal')).toBe(false);
    expect(screen.getAllByRole('listitem')[1]?.textContent).toContain('2. Talk');
    rerender(<ProcessTrack label="Process" steps={steps} orientation="horizontal" reveal />);
    expect(screen.getByRole('list', { name: 'Process' }).getAttribute('data-reveal')).toBe('track');
    // En vertical también: los pasos entran en secuencia al llegar a la vista.
    rerender(<ProcessTrack label="Process" steps={steps} reveal />);
    expect(screen.getByRole('list', { name: 'Process' }).getAttribute('data-reveal')).toBe('track');
    rerender(<ProcessTrack label="Process" steps={steps} />);
    expect(screen.getByRole('list', { name: 'Process' }).hasAttribute('data-reveal')).toBe(false);
  });

  it('HudFrame crosshair draws four decorative registration marks without a box', () => {
    const html = renderToStaticMarkup(
      <HudFrame variant="crosshair">
        <p>Index</p>
      </HudFrame>,
    );
    expect(html.match(/data-crosshair/g)).toHaveLength(4);
    expect(html).not.toContain('bg-panel');
    expect(html).not.toContain('style=');
  });

  it('SearchInput underline keeps a visible focus ring and shows the hint only when empty', () => {
    const onValueChange = vi.fn();
    const { container, rerender } = render(
      <SearchInput
        id="q"
        label="Search"
        clearLabel="Clear"
        value=""
        onValueChange={onValueChange}
        variant="underline"
        hint={<span>⌘K</span>}
      />,
    );
    const wrapper = container.firstElementChild;
    expect(wrapper?.className).toContain('border-b');
    expect(wrapper?.className).toContain('focus-within:outline-ring');
    expect(screen.getByText('⌘K')).toBeTruthy();
    rerender(
      <SearchInput
        id="q"
        label="Search"
        clearLabel="Clear"
        value="node"
        onValueChange={onValueChange}
        variant="underline"
        hint={<span>⌘K</span>}
      />,
    );
    expect(screen.queryByText('⌘K')).toBeNull();
  });

  it('SocialLinks: glyph plus a visible name, new tab with nofollow, nothing when empty', () => {
    render(
      <SocialLinks
        label="Redes de Acme"
        newTabLabel="(se abre en otra pestaña)"
        items={[
          { network: 'linkedin', href: 'https://www.linkedin.com/company/acme', label: 'LinkedIn' },
          { network: 'github', href: 'https://github.com/acme', label: 'GitHub' },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Redes de Acme' });
    const links = list.querySelectorAll('a');
    expect(links).toHaveLength(2);
    const first = screen.getByRole('link', { name: /LinkedIn/ });
    expect(first.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(first.getAttribute('target')).toBe('_blank');
    expect(first.textContent).toContain('(se abre en otra pestaña)');
    cleanup();
    const { container } = render(<SocialLinks label="x" newTabLabel="y" items={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('BrandScope sets the brand variables through CSSOM, never a style attribute in SSR', () => {
    const tokens = {
      brand: '#0057ff',
      brandText: '#3677ff',
      brandMark: '#0057ff',
      onBrand: '#ffffff',
      brandHover: '#0045d6',
    };
    const html = renderToStaticMarkup(
      <BrandScope theme="dark" tokens={tokens}>
        <span>x</span>
      </BrandScope>,
    );
    expect(html).not.toContain('style=');
    expect(html).toContain('data-careers-brand');
    const { container, rerender } = render(
      <BrandScope theme="light" tokens={tokens}>
        <span>x</span>
      </BrandScope>,
    );
    const node = container.firstElementChild as HTMLElement;
    expect(node.getAttribute('data-theme')).toBe('light');
    expect(node.style.getPropertyValue('--hm-brand')).toBe('#0057ff');
    expect(node.style.getPropertyValue('--hm-on-brand')).toBe('#ffffff');
    // Un valor que no es #rrggbb (o null) quita las variables: vuelve el ámbar.
    rerender(
      <BrandScope theme="light" tokens={{ ...tokens, brand: 'red;}body{x' }}>
        <span>x</span>
      </BrandScope>,
    );
    expect(node.style.getPropertyValue('--hm-brand')).toBe('');
    rerender(
      <BrandScope theme="light" tokens={null}>
        <span>x</span>
      </BrandScope>,
    );
    expect(node.style.getPropertyValue('--hm-brand-text')).toBe('');
  });
});
