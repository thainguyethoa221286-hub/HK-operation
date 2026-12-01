'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Wrench, X, Check, CalendarClock } from 'lucide-react';
import type { Room, MaintenanceIssue } from '@/lib/types';
import { getMaintenanceIssues, updateMaintenanceIssue, updateRoomFields } from '@/lib/api';
import RoomCard from '@/components/RoomCard';
import { ENG_NAME_KEY, buildNoteLine, appendNoteLine, formatDMYHM, splitNotes, NoteLine } from '@/lib/maintenanceNotes';

/* =========================================================
   SƠ ĐỒ SỬA CHỮA — chỉ dành cho tài khoản vai trò "Kỹ thuật"
   - Chỉ hiện các phòng đang có cờ Sửa chữa, mỗi phòng là 1 thẻ cửa (RoomCard).
   - Dưới thẻ: nội dung sửa + "Hẹn ngày sửa dd/MM/yyyy" (hoặc "Chưa hẹn ngày sửa").
   - Bấm thẻ mở cửa sổ chi tiết: hẹn ngày, ghi chú, tên kỹ thuật (bắt buộc), Hoàn thành.
   - Hoàn thành: đóng sự cố (Maintenance -> Đã xong, ghi giờ + người sửa) và gỡ cờ Sửa chữa trên sơ đồ HK.
   ========================================================= */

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
  const [actionError, setActionError] = useState('');
  const [engName, setEngName] = useState('');

  // Số thao tác ghi đang chạy: trong lúc đó không tải lại danh sách (tránh ghi đè thay đổi vừa bấm)
  const pendingWrites = useRef(0);
  const track = async <T,>(fn: () => Promise<T>): Promise<T> => {
    pendingWrites.current += 1;
    try {
      return await fn();
    } finally {
      pendingWrites.current -= 1;
    }
  };

  const refresh = () => {
    if (pendingWrites.current > 0) return;
    getMaintenanceIssues()
      .then((data) => { setIssues(data); setLoadError(''); })
      .catch((err) => setLoadError(err?.message || 'Không tải được sự cố.'));
  };

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 15000);
    try {
      setEngName(localStorage.getItem(ENG_NAME_KEY) || '');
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

  const saveEngName = (value: string) => {
    setEngName(value);
    try { localStorage.setItem(ENG_NAME_KEY, value); } catch {}
  };
  const nameOk = engName.trim().length > 0;

  // Chỉ các phòng đang sửa, nhóm theo tầng (tầng nhỏ đến lớn)
  const floors = useMemo(() => {
    const map = new Map<string, Room[]>();
    rooms.filter(hasRepairFlag).forEach((r) => {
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
    setActionError('');
    const due = issue?.dueDate ? parseDMY(issue.dueDate) : null;
    setDueDraft(toInputDate(due || new Date()));
  };

  /** Thêm 1 dòng ghi chú (không ghi đè) — cần có tên kỹ thuật */
  const addNote = async () => {
    if (!selectedIssue || !noteDraft.trim() || !nameOk) return;
    const id = selectedIssue.id;
    const notes = appendNoteLine(selectedIssue.notes, buildNoteLine(noteDraft, engName.trim(), true));
    setIssues((prev) => prev.map((i) => (i.id === id ? { ...i, notes } : i)));
    setNoteDraft('');
    setActionError('');
    try {
      const res = await track(() => updateMaintenanceIssue(id, { notes }));
      if (!res.success) throw new Error('save failed');
    } catch {
      setActionError('Chưa lưu được ghi chú. Vui lòng thử lại.');
      refresh();
    }
  };

  /** Lưu ngày hẹn sửa — báo lỗi rõ ràng nếu không lưu được */
  const saveDue = async () => {
    if (!selectedIssue) {
      setActionError('Phòng này chưa có ticket Maintenance nên chưa lưu được ngày hẹn.');
      return;
    }
    const d = fromInputDate(dueDraft);
    if (!d) {
      setActionError('Chọn ngày hẹn trước khi lưu.');
      return;
    }
    const id = selectedIssue.id;
    const dueDate = formatDMY(d);
    setIssues((prev) => prev.map((i) => (i.id === id ? { ...i, dueDate } : i)));
    setActionError('');
    try {
      const res = await track(() => updateMaintenanceIssue(id, { dueDate }));
      if (!res.success) throw new Error('save failed');
    } catch {
      setActionError('Chưa lưu được ngày hẹn. Vui lòng thử lại.');
      refresh();
    }
  };

  const clearDue = async () => {
    if (!selectedIssue) return;
    const id = selectedIssue.id;
    setIssues((prev) => prev.map((i) => (i.id === id ? { ...i, dueDate: '' } : i)));
    setActionError('');
    try {
      const res = await track(() => updateMaintenanceIssue(id, { dueDate: '' }));
      if (!res.success) throw new Error('save failed');
    } catch {
      setActionError('Chưa bỏ được ngày hẹn. Vui lòng thử lại.');
      refresh();
    }
  };

  /** Hoàn thành: đóng sự cố (ghi giờ + tên người sửa) rồi gỡ cờ Sửa chữa trên sơ đồ HK */
  const completeRepair = async () => {
    if (!selected || !nameOk || busy) return;
    setBusy(true);
    setActionError('');
    const who = engName.trim();
    const maPhong = selected.MaPhong;
    const flags = parseFlags(selected.Flags).filter((f) => f !== 'SuaChua').join(',');
    try {
      if (selectedIssue) {
        const id = selectedIssue.id;
        const notes = appendNoteLine(selectedIssue.notes, buildNoteLine('Hoàn thành', who, true));
        const completedAt = formatDMYHM(new Date());
        const changes: { status: MaintenanceIssue['status']; notes: string; completedAt: string; completedBy: string } = { status: 'Đã xong', notes, completedAt, completedBy: who };
        const res = await track(() => updateMaintenanceIssue(id, changes));
        if (!res.success) throw new Error('save failed');
        setIssues((prev) => prev.map((i) => (i.id === id ? { ...i, ...changes } : i)));
      }
      await track(() => updateRoomFields(maPhong, { Flags: flags }));
      setRooms((prev) => prev.map((r) => (r.MaPhong === maPhong ? { ...r, Flags: flags } : r)));
      setSelectedRoom(null);
    } catch {
      setActionError('Chưa hoàn thành được. Vui lòng thử lại.');
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const noteLines = splitNotes(selectedIssue?.notes || '');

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

      {floors.length === 0 && !loadError && (
        <div className="rounded-2xl bg-white border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500">
          Hiện không có phòng nào cần sửa.
        </div>
      )}

      <div className="space-y-5">
        {floors.map(({ floor, rooms: floorRooms }) => (
          <div key={floor}>
            <div className="text-[12px] font-bold text-slate-500 mb-2">Tầng {floor}</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 2xl:grid-cols-8 gap-3">
              {floorRooms.map((room) => {
                const issue = openIssueOf(room.MaPhong);
                const text = issue?.issueDescription || room.GhiChuSuaChua || 'Sửa chữa';
                return (
                  <div key={room.MaPhong} className="flex flex-col">
                    <div role="button" tabIndex={0} onClick={() => openRoom(room.MaPhong)} className="cursor-pointer">
                      <RoomCard room={room} readOnly onClick={() => openRoom(room.MaPhong)} />
                    </div>
                    <div className="mt-1.5 rounded-xl border border-red-300 bg-red-50 px-2.5 py-2">
                      <div className="text-[15px] font-bold text-red-700 leading-snug break-words">{text}</div>
                      <div className={`text-[13px] font-bold mt-0.5 ${issue?.dueDate ? 'text-blue-700' : 'text-slate-500'}`}>
                        {issue?.dueDate ? `Hẹn ngày sửa ${issue.dueDate}` : 'Chưa hẹn ngày sửa'}
                      </div>
                    </div>
                  </div>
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

            {/* Tên kỹ thuật — bắt buộc (tài khoản dùng chung nên mỗi người tự nhập) */}
            <div className="mb-3">
              <label className="block text-[12px] font-bold text-slate-600 mb-1">
                Tên kỹ thuật <span className="text-red-500">*</span>
              </label>
              <input
                value={engName}
                onChange={(e) => saveEngName(e.target.value)}
                placeholder="Nhập tên của bạn"
                className={`w-full border rounded-lg px-2.5 py-1.5 text-sm bg-white ${nameOk ? 'border-slate-200' : 'border-orange-300'}`}
              />
              {!nameOk && <div className="text-[11px] text-orange-600 mt-1">Nhập tên trước khi ghi chú hoặc hoàn thành.</div>}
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
                        <div key={i} className="text-[12px] bg-slate-50 border border-slate-100 rounded-lg px-2 py-1 leading-snug break-words">
                          <NoteLine line={l} />
                        </div>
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
                      disabled={!noteDraft.trim() || !nameOk}
                      className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-700 border border-slate-200 bg-white disabled:opacity-40"
                    >
                      Thêm
                    </button>
                  </div>
                </div>
              </>
            )}

            {actionError && <div className="text-[12px] text-red-600 font-semibold mb-2">⚠ {actionError}</div>}

            <button
              type="button"
              onClick={completeRepair}
              disabled={busy || !nameOk}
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
