/* =========================================================
   Ghi chú & thời gian dùng chung cho màn Maintenance và Sơ đồ sửa chữa (Kỹ thuật)
   - Mỗi dòng ghi chú: "[dd/MM HH:mm · Tên] nội dung"
   - Dòng do Kỹ thuật ghi: "[dd/MM HH:mm · Tên · KT] nội dung"
     -> phần nội dung in đậm màu xanh dương; thời gian và tên màu xám.
   ========================================================= */

/** Tên lưu trên máy của kỹ thuật viên đang thao tác (tài khoản dùng chung nên phải nhập tên) */
export const ENG_NAME_KEY = 'hk_ky_thuat_ten';
/** Đuôi đánh dấu dòng ghi chú của Kỹ thuật */
export const ENG_TAG = 'KT';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** "dd/MM HH:mm" — thời điểm hiện đầu mỗi dòng ghi chú */
export function noteStamp(d: Date): string {
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "dd/MM/yyyy HH:mm" — lưu và hiện thời điểm hoàn thành ("Sửa: ...") */
export function formatDMYHM(d: Date): string {
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Tạo 1 dòng ghi chú mới (thời điểm = lúc bấm lưu) */
export function buildNoteLine(text: string, who: string, isEng: boolean): string {
  const tag = isEng ? ` · ${ENG_TAG}` : '';
  return `[${noteStamp(new Date())} · ${who}${tag}] ${text.trim()}`;
}

/** Nối thêm 1 dòng vào cuối ghi chú cũ (không ghi đè) */
export function appendNoteLine(notes: string, line: string): string {
  return notes ? `${notes}\n${line}` : line;
}

/** Tách ghi chú thành các dòng không rỗng */
export function splitNotes(notes: string): string[] {
  return notes ? notes.split('\n').filter((l) => l.trim()) : [];
}

/** Hiện 1 dòng ghi chú: thời gian + tên màu xám; dòng của Kỹ thuật thì nội dung in đậm xanh dương */
export function NoteLine({ line }: { line: string }) {
  const m = line.match(/^\[([^\]]*)\]\s?([\s\S]*)$/);
  if (!m) return <span className="text-slate-600">{line}</span>;
  const head = m[1];
  const body = m[2];
  const isEng = / · KT$/.test(head);
  return (
    <>
      <span className="text-slate-400">[{head}]</span>{' '}
      <span className={isEng ? 'text-blue-700 font-bold' : 'text-slate-600'}>{body}</span>
    </>
  );
}
