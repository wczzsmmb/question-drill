import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Button } from './ui/button';
import { Modal } from './ui/responsive-dialog';
import { setHasNotice } from '../lib/notice';

const SEEN_KEY = 'kaoyan.notice.seen';

function renderMarkdown(text: string) {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  let paragraph: string[] = [];

  const flushList = () => {
    if (list.length === 0) return;
    blocks.push(
      <ul key={`l-${blocks.length}`} className="ml-4 list-disc space-y-1 text-body leading-7 text-foreground">
        {list.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>,
    );
    list = [];
  };
  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push(
      <p key={`p-${blocks.length}`} className="text-body leading-7 text-foreground">
        {paragraph.join(' ')}
      </p>,
    );
    paragraph = [];
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushList();
      flushParagraph();
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flushList();
      flushParagraph();
      blocks.push(
        <h3
          key={`h-${blocks.length}`}
          className={
            heading[1].length === 1
              ? 'text-heading font-semibold text-foreground'
              : 'mt-1 text-label font-semibold text-foreground'
          }
        >
          {heading[2]}
        </h3>,
      );
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      list.push(bullet[1]);
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushList();
  flushParagraph();
  return blocks;
}

/** 公告：读取 public/notice.md，每天首次打开时弹一次；顶栏的公告按钮可再次唤起 */
export function NoticeHost() {
  const location = useLocation();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch('/notice.md', { cache: 'no-store' })
      .then((response) => (response.ok ? response.text() : ''))
      .then((content) => {
        if (!alive || !content.trim()) return;
        setText(content);
        setHasNotice(true);
        const today = new Date().toISOString().slice(0, 10);
        if (localStorage.getItem(SEEN_KEY) !== today && !location.pathname.startsWith('/practice')) {
          setOpen(true);
        }
      })
      .catch(() => undefined);
    const reopen = () => setOpen(true);
    window.addEventListener('kaoyan:notice', reopen);
    return () => {
      alive = false;
      setHasNotice(false);
      window.removeEventListener('kaoyan:notice', reopen);
    };
    // 只在启动时判断一次，切页不再自动弹
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function close() {
    localStorage.setItem(SEEN_KEY, new Date().toISOString().slice(0, 10));
    setOpen(false);
  }

  if (!text) return null;

  return (
    <Modal
      open={open}
      onClose={close}
      title="公告"
      footer={
        <Button className="w-full font-semibold" onClick={close}>
          知道了
        </Button>
      }
    >
      <div className="space-y-2.5 pb-1">{renderMarkdown(text)}</div>
    </Modal>
  );
}
