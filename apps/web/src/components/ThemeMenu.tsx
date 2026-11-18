import { Button, useMenu } from './ui';
import { Icon } from './Icon';
import { useT } from '../lib/i18n';
import { useTheme, type ThemeMode } from '../lib/theme';

export function ThemeMenu() {
  const { t } = useT(); const { mode, resolved, setMode } = useTheme(); const m = useMenu();
  const items: Array<[ThemeMode, 'sun' | 'moon' | 'monitor']> = [['light', 'sun'], ['dark', 'moon'], ['system', 'monitor']];
  return (
    <div className="menu-wrap" ref={m.ref}>
      <Button small icon variant="ghost" aria-label={t('theme')} aria-expanded={m.open} onClick={() => m.setOpen(!m.open)}><Icon name={resolved === 'dark' ? 'moon' : 'sun'} /></Button>
      {m.open && <div className="menu" role="menu" style={{ minWidth: 160 }}>{items.map(([k, ic]) => <button key={k} role="menuitemradio" aria-checked={mode === k} className={mode === k ? 'on' : ''} onClick={() => { setMode(k); m.setOpen(false); }}><Icon name={ic} />{t(`theme.${k}`)}</button>)}</div>}
    </div>
  );
}
export function LangButton() { const { t, toggle } = useT(); return <Button small variant="ghost" onClick={toggle} aria-label="language"><Icon name="globe" />{t('language')}</Button>; }
