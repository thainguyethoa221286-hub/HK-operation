'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Wrench, X, Check, CalendarClock } from 'lucide-react';
import type { Room, MaintenanceIssue } from '@/lib/types';
import { getMaintenanceIssues, updateMaintenanceIssue, updateRoomFields } from '@/lib/api';

/* =========================================================
   SƠ ĐỒ KỸ THUẬT — chỉ dành cho tài khoản vai trò "Kỹ thuật"
   - Sơ đồ đầy đủ các phòng nhưng phòng KHÔNG có sự cố bị mờ, không bấm được.
   - Phòng có cờ "Sửa chữa" hiện thẻ nổi bật; bấm vào mở thẻ chi tiết.
   - Thẻ có: mô tả lỗi, ngày hẹn sửa, ghi chú theo thời gian, nút Hoàn thành.
   - Hoàn thành: đóng sự cố (Maintenance -> Đã xong) và gỡ cờ Sửa chữa trên sơ đồ HK.
   ========================================================= */

const ACCOUNT_KEY = 'hk_pro_account';

function pad(n: number) { return String(n).padStart(2, '0'); }
function formatDMY(d: Date) { return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; }
function parseDMY(s: string): Date | null {
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : null;
}
function toInputDate(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fromInputDate(s: string): Date | null {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function noteStamp(d: Date) { return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function parseFlags(flags: string): string[] {
  return (flags || '').split(',').map((s) => s.trim()).filter(Boolean);
}
function hasRepairFlag(room: Room): boolean {
  return parseFlags(room.Flags).includes('SuaChua');
}

export default function EngRepairMap({
  rooms,
  setRooms,
}: {
  rooms: Room[];
  setRooms: Dispatch<SetStateAction<Room[]>>;
}) {
  const [issues, setIssues] = useState<MaintenanceIssue[]>([]);
  const [loadError, setLoadError] = useState('');
  const [selectedRoom, setSelectedRoom] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [dueDraft, setDueDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [authorName, setAuthorName] = useState('');

  const refresh = () => {
    getMaintenanceIssues()
      .then((data) => { setIssues(data); setLoadError(''); })
      .catch((err) => setLoadError(err?.message || 'Không tải được sự cố.'));
  };

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 15000);
    try {
      const acc = JSON.parse(localStorage.getItem(ACCOUNT_KEY) || 'null');
      setAuthorName(acc?.hoTen || '');
    } catch {}
    return () => clearInterval(timer);
  }, []);

  /** Sự cố đang mở mới nhất của 1 phòng */
  const openIssueOf = (maPhong: string): MaintenanceIssue | null => {
    const list = issues
      .filter((i) => i.roomNo === maPhong && i.status !== 'Đã xong')
      .sort((a, b) => b.id - a.id);
    return list[0] || null;
  };

  // Nhóm phòng theo tầng, tầng nhỏ đến lớn
  const floors = useMemo(() => {
    const map = new Map<string, Room[]>();
    rooms.forEach((r) => {
      const f = String(r.Tang || '');
      if (!map.has(f)) map.set(f, []);
      map.get(f)!.push(r);
    });
    return Array.from(map.entries())
      .sort(([a], [b]) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0))
      .map(([floor, list]) => ({ floor, rooms: list.sort((x, y) => String(x.MaPhong).localeCompare(String(y.MaPhong), undefined, { numeric: true })) }));
  }, [rooms]);

  const selected = selectedRoom ? rooms.find((r) => r.MaPhong === selectedRoom) || null : null;
  const selectedIssue = selected ? openIssueOf(selected.MaPhong) : null;
  const repairCount = rooms.filter(hasRepairFlag).length;

  const openRoom = (maPhong: string) => {
    const issue = openIssueOf(maPhong);
    setSelectedRoom(maPhong);
    setNoteDraft('');
    const due = issue?.dueDate ? parseDMY(issue.dueDate) : null;
    setDueDraft(toInputDate(due || new Date()));
  };

  /** Thêm 1 dòng ghi chú (không ghi đè) */
  const addNote = async () => {
    if (!selectedIssue || !noteDraft.trim()) return;
    const line = `[${noteStamp(new Date())} · ${authorName || 'Kỹ thuật'}] ${noteDraft.trim()}`;
    const notes = selectedIssue.notes ? `${selectedIssue.notes}\n${line}` : line;
    setIssues((prev) => prev.map((i) => (i.id === selectedIssue.id ? { ...i, notes } : i)));
    setNoteDraft('');
    await updateMaintenanceIssue(selectedIssue.id, { notes });
  };

  /** Lưu ngày hẹn sửa (trạng thái Hẹn ngày sửa) */
  const saveDue = async () => {
    if (!selectedIssue) return;
    const d = fromInputDate(dueDraft);
    if (!d) return;
    const dueDate = formatDMY(d);
    setIssues((prev) => prev.map((i) => (i.id === selectedIssue.id ? { ...i, dueDate } : i)));
    await updateMaintenanceIssue(selectedIssue.id, { dueDate });
  };

  const clearDue = async () => {
    if (!selectedIssue) return;
    setIssues((prev) => prev.map((i) => (i.id === selectedIssue.id ? { ...i, dueDate: '' } : i)));
    await updateMaintenanceIssue(selectedIssue.id, { dueDate: '' });
  };

  /** Hoàn thành: đóng sự cố + gỡ cờ Sửa chữa trên sơ đồ HK */
  const completeRepair = async () => {
    if (!selected || busy) return;
    setBusy(true);
    const maPhong = selected.MaPhong;
    const flags = parseFlags(selected.Flags).filter((f) => f !== 'SuaChua').join(',');
    const who = authorName || 'Kỹ thuật';
    const doneLine = `[${noteStamp(new Date())} · ${who}] Hoàn thành`;

    setRooms((prev) => prev.map((r) => (r.MaPhong === maPhong ? { ...r, Flags: flags } : r)));
    if (selectedIssue) {
      const notes = selectedIssue.notes ? `${selectedIssue.notes}\n${doneLine}` : doneLine;
      setIssues((prev) => prev.map((i) => (i.id === selectedIssue.id ? { ...i, status: 'Đã xong', notes } : i)));
      await updateMaintenanceIssue(selectedIssue.id, { status: 'Đã xong', notes });
    }
    await updateRoomFields(maPhong, { Flags: flags });
    setBusy(false);
    setSelectedRoom(null);
  };

  const noteLines = selectedIssue?.notes ? selectedIssue.notes.split('\n').filter((l) => l.trim()) : [];

  return (
    <div>
      <div className="flex items-end justify-between gap-3 mb-4">
        <div>
          <div className="text-[10.5px] font-bold tracking-[0.14em] text-slate-400 uppercase">M Hotel Saigon · Kỹ thuật</div>
          <h1 className="text-[20px] font-extrabold tracking-tight flex items-center gap-2">
            <Wrench className="w-5 h-5 text-slate-500" /> Sơ đồ sửa chữa
          </h1>
        </div>
        <div className="text-xs text-slate-500 tabular-nums">{repairCount} phòng đang sửa</div>
      </div>

      {loadError && <div className="text-sm text-red-500 mb-3">⚠ {loadError}</div>}

      <div className="space-y-5">
        {floors.map(({ floor, rooms: floorRooms }) => (
          <div key={floor}>
            <div className="text-[12px] font-bold text-slate-500 mb-2">Tầng {floor}</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 2xl:grid-cols-8 gap-2">
              {floorRooms.map((room) => {
                if (!hasRepairFlag(room)) {
                  return (
                    <div
                      key={room.MaPhong}
                      className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 opacity-40 select-none"
                    >
                      <div className="text-[14px] font-bold tabular-nums text-slate-500">{room.MaPhong}</div>
                    </div>
                  );
                }
                const issue = openIssueOf(room.MaPhong);
                const text = issue?.issueDescription || room.GhiChuSuaChua || 'Sửa chữa';
                return (
                  <button
                    key={room.MaPhong}
                    type="button"
                    onClick={() => openRoom(room.MaPhong)}
                    className="text-left rounded-xl border border-orange-300 bg-white px-3 py-2.5 shadow-[0_6px_16px_-12px_rgba(234,88,12,.6)] hover:bg-orange-50 active:scale-[.99]"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[15px] font-extrabold tabular-nums text-slate-900">{room.MaPhong}</span>
                      <Wrench className="w-3.5 h-3.5 text-orange-600" />
                    </div>
                    <div className="text-[11.5px] text-slate-600 truncate mt-0.5">{text}</div>
                    {issue?.dueDate && (
                      <div className="text-[11px] font-bold text-blue-700 mt-0.5">Hẹn ngày sửa {issue.dueDate}</div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setSelectedRoom(null)}>
          <div
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-4 sm:p-5 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[17px] font-extrabold tabular-nums">
                  {selected.MaPhong}
                </div>
                <div>
                  <div className="text-[15px] font-extrabold text-slate-900">
                    {selectedIssue?.issueDescription || selected.GhiChuSuaChua || 'Sửa chữa'}
                  </div>
                  <div className="text-[12px] text-slate-500">
                    {selectedIssue ? `Báo ${selectedIssue.reportedDate} · ${selectedIssue.reportedBy}` : 'Chưa có ticket Maintenance'}
                  </div>
                </div>
              </div>
              <button type="button" onClick={() => setSelectedRoom(null)} aria-label="Đóng" className="w-8 h-8 flex items-center justify-center rounded-lg border border-slate-200 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedIssue && (
              <>
                <div className="rounded-xl bg-slate-50 border border-slate-100 p-3 mb-3">
                  <div className="text-[12px] font-bold text-slate-600 mb-2 flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-blue-600" /> Hẹn ngày sửa
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      type="date"
                      value={dueDraft}
                      onChange={(e) => setDueDraft(e.target.value)}
                      className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs bg-white"
                    />
                    <button type="button" onClick={saveDue} className="rounded-lg px-3 py-1.5 text-xs font-bold text-white bg-blue-600">Lưu hẹn</button>
                    {selectedIssue.dueDate && (
                      <button type="button" onClick={clearDue} className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-600 border border-slate-200 bg-white">Bỏ hẹn</button>
                    )}
                  </div>
                </div>

                <div className="mb-3">
                  <div className="text-[12px] font-bold text-slate-600 mb-1.5">Ghi chú</div>
                  {noteLines.length > 0 && (
                    <div className="space-y-1 mb-2">
                      {noteLines.map((l, i) => (
                        <div key={i} className="text-[12px] text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-2 py-1 leading-snug break-words">{l}</div>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    <input
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNote(); } }}
                      placeholder="Thêm ghi chú…"
                      className="flex-1 min-w-0 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                    />
                    <button
                      type="button"
                      onClick={addNote}
                      disabled={!noteDraft.trim()}
                      className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-700 border border-slate-200 bg-white disabled:opacity-40"
                    >
                      Thêm
                    </button>
                  </div>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={completeRepair}
              disabled={busy}
              className="w-full flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-extrabold text-white bg-emerald-600 disabled:opacity-50"
            >
              <Check className="w-4 h-4" strokeWidth={3} /> {busy ? 'Đang lưu…' : 'Hoàn thành'}
            </button>
            <p className="text-[11px] text-slate-400 mt-2 text-center">Bấm xong, cờ lê trên sơ đồ HK sẽ biến mất.</p>
          </div>
        </div>
      )}
    </div>
  );
}
