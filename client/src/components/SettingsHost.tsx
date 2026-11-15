import { useEffect, useState } from 'react';
import { SettingsContent } from '../pages/SettingsPage';
import { Modal } from './ui/responsive-dialog';

/** 设置面板：从顶部齿轮直接弹出，不再跳页 */
export function SettingsHost() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const openPanel = () => setOpen(true);
    window.addEventListener('kaoyan:settings', openPanel);
    return () => window.removeEventListener('kaoyan:settings', openPanel);
  }, []);

  return (
    <Modal open={open} onClose={() => setOpen(false)} title="设置" className="max-w-phone">
      <SettingsContent compact />
    </Modal>
  );
}
