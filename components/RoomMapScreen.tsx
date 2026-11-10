'use client';

import { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Room, Account } from '@/lib/types';
import RoomCard from '@/components/RoomCard';
import RoomModal from '@/components/RoomModal';
import ConfirmDialog from '@/components/ConfirmDialog';
import { saveTodayReport } from '@/lib/dailyArchive';
import { updateRoomField, bulkUpdateFromAI, readPdfWithAI, fetchRooms, startInspectionLog, endInspectionLog, logTaskAction } from '@/lib/api';

const LEGEND = [
  { label: 'Dơ', dot: 'bg-red-500' },
  { label: 'Đang dọn', dot: 'bg-blue-500' },
  { label: 'Sạch', dot: 'bg-yellow-400' },
  { label: 'Đã kiểm', dot: 'bg-green-500' },
  { label: 'OOO', dot: 'bg-slate-400' },
];

// 3 phòng Penthouse đặc biệt — chiếm 2 cột trong lưới sơ đồ, nội dung to hơn
const SPECIAL_ROOMS = ['777', '888', '999'];

interface RoomMapScreenProps {
  rooms: Room[];
  setRooms: React.Dispatch<React.SetStateAction<Room[]>>;
  staffList: string[];
  account: Account | null;
}

export default function RoomMapScreen({ rooms, setRooms, staffList, account }: RoomMapScreenProps) {
  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
  const [aiSyncing, setAiSyncing] = useState(false);
  // Bảng XÁC NHẬN trước khi Đồng bộ dữ liệu (tránh bấm nhầm — dữ liệu ca cũ sẽ bị xoá)
  const [syncAsk, setSyncAsk] = useState(false);
  const [aiMessage, setAiMessage] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const byFloor = rooms.reduce<Record<string, Room[]>>((acc, r) => {
    (acc[r.Tang] = acc[r.Tang] || []).push(r);
    return acc;
  }, {});
  const floors = Object.keys(byFloor).sort((a, b) => Number(a) - Number(b));

  // NHÂN VIÊN HK: chỉ XEM sơ đồ phòng — không mở bảng chi tiết phòng, không Đồng bộ AI
  const viewOnly = account?.vaiTro === 'HKStaff';
  const openModal = (room: Room) => { if (!viewOnly) setActiveRoom(room); };
  const closeModal = () => setActiveRoom(null);

  const handleSave = async (maPhong: string, changesIn: Partial<Room>) => {
    // Bật MKR (TrangDiem) cho phòng đang DND / Từ chối (RF) -> trả nhiệm vụ về "Chưa dọn".
    // Kiểm tra theo dữ liệu MỚI NHẤT của phòng (danh sách rooms đã được làm mới định kỳ), KHÔNG theo
    // dữ liệu lúc vừa mở bảng — tránh trường hợp nhân viên vừa bấm RF/DND mà bảng Admin chưa kịp thấy.
    const changes: Partial<Room> = { ...changesIn };
    const latest = rooms.find((r) => r.MaPhong === maPhong);
    const mkrOn = (changes.Flags ?? latest?.Flags ?? '').split(',').map((f) => f.trim()).includes('TrangDiem');
    if (mkrOn && latest && (latest.TaskStatus === 'DND' || latest.TaskStatus === 'Refused')) {
      changes.TaskStatus = 'Chưa dọn';
      changes.StartTime = '';
    }
    // Giám sát CỐ Ý chuyển 1 phòng nhân viên đã dọn xong về "Phòng dơ" (kiểm không đạt / cần dọn lại)
    // -> trả nhiệm vụ về "Chưa dọn" để thẻ ở màn Nhiệm vụ trắng lại, nhân viên dọn lại; Sơ đồ & thẻ khớp nhau.
    if (changes.HkStatus === 'Phòng dơ' && latest?.TaskStatus === 'Hoàn thành') {
      changes.TaskStatus = 'Chưa dọn';
      changes.StartTime = '';
      changes.EndTime = '';
      changes.Duration = '';
      logTaskAction(maPhong, account?.hoTen || 'Giám sát', 'Giám sát trả phòng dơ').catch(() => {});
    }
    setRooms((prev) => prev.map((r) => (r.MaPhong === maPhong ? { ...r, ...changes } : r)));
    const fieldMap: Record<string, string> = {
      HkStatus: 'HkStatus', FoStatus: 'FoStatus',
      NhanVienPhuTrach: 'NhanVienPhuTrach', GhiChu: 'GhiChu', GhiChuNV: 'GhiChuNV', GhiChuAdmin: 'GhiChuAdmin', GhiChuSuaChua: 'GhiChuSuaChua', Flags: 'Flags',
      // Bật MKR cho phòng đang DND/RF sẽ trả nhiệm vụ về "Chưa dọn" (xem RoomModal)
      TaskStatus: 'TaskStatus', StartTime: 'StartTime', EndTime: 'EndTime', Duration: 'Duration',
    };
    // Ghi SONG SONG toàn bộ field thay đổi (thay vì tuần tự từng cái) — giảm mạnh tổng thời gian
    // lưu, tránh vượt quá cửa sổ bảo vệ chống chớp tắt (EDIT_PROTECT_MS) khi Modal đổi nhiều field cùng lúc.
    await Promise.all(
      Object.entries(changes)
        .filter(([key]) => fieldMap[key])
        .map(([key, value]) => updateRoomField(maPhong, fieldMap[key], String(value)))
    );
  };

  const NHA_PHONG_TARGET_STATUSES = ['Phòng dơ', 'Phòng sạch', 'Phòng sửa chữa (OOO)'];
  const handleToggleInspecting = (maPhong: string, value: boolean) => {
    let newHkStatus: string | null = null;
    let newFlags: string | null = null;

    // Tính Flags mới 1 LẦN DUY NHẤT (dùng chung cho setRooms/setActiveRoom/ghi Sheet) — tránh lệch nhau.
    // Bấm KIỂM PHÒNG (value=true): thêm cờ DangKiem — PERSIST THẬT lên Sheet, không còn chỉ tồn tại
    // ở local state như trước (đây chính là lỗi mất trạng thái khi thoát app/refresh).
    // Bấm NHẢ PHÒNG (value=false): xoá cờ DangKiem + xoá luôn RUSH (đã hoàn thành nhiệm vụ).
    const computeFlags = (curFlags: string) => {
      const list = (curFlags || '').split(',').map((f) => f.trim()).filter(Boolean);
      if (value) {
        if (!list.includes('DangKiem')) list.push('DangKiem');
      } else {
        const idx1 = list.indexOf('DangKiem'); if (idx1 !== -1) list.splice(idx1, 1);
        const idx2 = list.indexOf('CayBac'); if (idx2 !== -1) list.splice(idx2, 1);
      }
      return list.join(',');
    };

    setRooms((prev) =>
      prev.map((r) => {
        if (r.MaPhong !== maPhong) return r;
        const hk = !value && NHA_PHONG_TARGET_STATUSES.includes(r.HkStatus) ? 'Đã kiểm tra' : r.HkStatus;
        if (hk !== r.HkStatus) newHkStatus = hk;
        const flags = computeFlags(r.Flags);
        if (flags !== (r.Flags || '')) newFlags = flags;
        return { ...r, HkStatus: hk, Flags: flags, isInspecting: value };
      })
    );
    setActiveRoom((prev) => {
      if (!prev || prev.MaPhong !== maPhong) return prev;
      const hk = !value && NHA_PHONG_TARGET_STATUSES.includes(prev.HkStatus) ? 'Đã kiểm tra' : prev.HkStatus;
      const flags = computeFlags(prev.Flags);
      return { ...prev, HkStatus: hk, Flags: flags, isInspecting: value };
    });
    if (newHkStatus) updateRoomField(maPhong, 'HkStatus', newHkStatus);
    if (newFlags !== null) updateRoomField(maPhong, 'Flags', newFlags);

    // Ghi Lịch sử kiểm phòng của giám sát/admin — bấm KIỂM PHÒNG mở dòng mới (StartTime),
    // bấm NHẢ PHÒNG tìm đúng dòng đang mở của phòng đó và điền EndTime + tình trạng sau khi nhả.
    const giamSat = account?.hoTen || 'Giám sát';
    if (value) {
      startInspectionLog(maPhong, giamSat);
    } else {
      const finalStatus = newHkStatus || 'Đã kiểm tra';
      endInspectionLog(maPhong, finalStatus);
    }
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAiSyncing(true);
    setAiMessage('Đang đọc file PDF...');
    try {
      // BƯỚC 1 — AI đọc PDF, trả về danh sách trạng thái phòng mới nhất
      setAiMessage('AI đang phân tích trạng thái phòng...');
      const aiRooms = await readPdfWithAI(file);

      // BƯỚC 2 — Ghi đè lên Google Sheet theo từng lô, BẮT BUỘC xác nhận success:true
      // trước khi coi là hoàn tất. Nếu bất kỳ lô nào lỗi, dừng lại và báo rõ cho người dùng
      // thay vì âm thầm coi như thành công.
      // BƯỚC 1.5 — Lưu 1 bản báo cáo ca cũ vào Kho báo cáo TRƯỚC khi xoá (lỡ đồng bộ giữa ngày vẫn xem lại được)
      setAiMessage('Đang lưu báo cáo ca cũ vào Kho báo cáo...');
      try {
        await saveTodayReport(account?.hoTen ? 'Trước Đồng bộ AI · ' + account.hoTen : 'Trước Đồng bộ AI', false);
      } catch (err) {
        console.warn('[HK PRO] Lưu báo cáo trước Đồng bộ AI lỗi:', err);
      }

      setAiMessage('Đang ghi ' + aiRooms.length + ' phòng lên Google Sheet...');
      const chunkSize = 15;
      let totalUpdated = 0;
      const allNotFound: string[] = [];
      for (let i = 0; i < aiRooms.length; i += chunkSize) {
        const chunk = aiRooms.slice(i, i + chunkSize);
        // CHỈ lô đầu tiên chạy bước reset (xoá ca cũ); các lô sau chỉ ghi thêm dữ liệu WS mới
        const result = await bulkUpdateFromAI(chunk, i === 0);
        if (!result || !result.success) {
          throw new Error(
            'Ghi lên Google Sheet thất bại ở lô phòng ' + (i + 1) + '-' + Math.min(i + chunkSize, aiRooms.length) +
            (result?.error ? ': ' + result.error : '')
          );
        }
        totalUpdated += result.updated || 0;
        if (result.notFound?.length) allNotFound.push(...result.notFound);
      }

      // BƯỚC 3 — Sheet đã xác nhận ghi xong -> tải lại dữ liệu CHUẨN từ Sheet để hiển thị,
      // không dùng dữ liệu AI cục bộ nữa (tránh lệch giữa UI và Sheet thật).
      setAiMessage('Đang tải lại dữ liệu chuẩn từ Google Sheet...');
      const freshRooms = await fetchRooms();
      setRooms(freshRooms);

      // Đánh dấu mốc "vừa Đồng bộ AI xong" vào LocalStorage — màn Phân công (AssignScreen) và màn
      // Nhiệm vụ/Lịch sử kiểm phòng (TaskScreen) đọc mốc này để TỰ ĐỘNG reset state cục bộ của mình
      // (xoá tên nhân viên khỏi Tag N1/N2/N3..., xoá bảng Lịch sử kiểm phòng cũ) ngay khi mở lại màn đó,
      // vì phòng/dữ liệu ca cũ vừa bị reset sạch trên Sheet (xem bulkUpdateFromAI ở Code.gs).
      try { localStorage.setItem('hk_last_ai_sync', String(Date.now())); } catch {}

      const notFoundNote = allNotFound.length ? ` (không tìm thấy phòng: ${allNotFound.join(', ')})` : '';
      setAiMessage(`✓ Hoàn tất! Đã cập nhật ${totalUpdated} phòng${notFoundNote}`);
      setTimeout(() => setAiSyncing(false), 1500);
    } catch (err: any) {
      setAiMessage('Lỗi: ' + err.message);
      setTimeout(() => setAiSyncing(false), 3500);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <>
      <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-[19px] font-bold">Sơ đồ phòng khách sạn</h1>
          {viewOnly ? (
            <span className="rounded-lg px-3 py-1.5 text-[12px] font-bold text-slate-600 bg-white/80 border border-slate-200">Chỉ xem</span>
          ) : (
            <button
              onClick={() => setSyncAsk(true)}
              disabled={aiSyncing}
              className="bg-white border border-blue-200 rounded-xl px-3.5 py-2 text-[13px] font-bold text-blue-600 flex items-center gap-1.5 shadow-sm hover:bg-blue-50 transition disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${aiSyncing ? 'animate-spin' : ''}`} /> ĐỒNG BỘ DỮ LIỆU
            </button>
          )}
          <input ref={fileInputRef} type="file" accept="application/pdf" className="hidden" onChange={handlePdfUpload} />
        </div>
        {/* Chú thích màu — gom gọn trong 1 khung bo tròn */}
        <div className="inline-flex items-center gap-3 flex-wrap rounded-full bg-white/80 border border-white px-3.5 py-1.5 shadow-sm text-[12px] font-semibold text-slate-600">
          {LEGEND.map((l) => (
            <span key={l.label} className="flex items-center gap-1.5 whitespace-nowrap">
              <i className={`w-2.5 h-2.5 rounded-full inline-block ${l.dot}`} />
              {l.label}
            </span>
          ))}
        </div>
      </div>

      <ConfirmDialog
        open={syncAsk}
        title="Đồng bộ dữ liệu ca mới?"
        points={[
          'Dữ liệu ca cũ sẽ bị XOÁ: trạng thái dọn, phân công, ghi chú, DND/RF trên sơ đồ.',
          'Lịch sử phòng và lịch sử chìa khoá hôm nay cũng bị xoá.',
          'Báo cáo ca cũ được tự lưu vào Kho báo cáo trước khi xoá.',
          'Bấm "Đồng ý" rồi chọn file WS (PDF) mới.',
        ]}
        warning="Không thể hoàn tác"
        confirmLabel="Đồng ý, chọn file"
        cancelLabel="Huỷ"
        onCancel={() => setSyncAsk(false)}
        onConfirm={() => { setSyncAsk(false); fileInputRef.current?.click(); }}
      />

      {floors.map((floor) => (
        <div key={floor}>
          <div className="text-xs font-bold tracking-wide text-slate-500 my-4 hk-on-bg">TẦNG {floor}</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 2xl:grid-cols-8 gap-2.5 md:gap-3">
            {byFloor[floor].map((room) => {
              const isSpecial = SPECIAL_ROOMS.includes(room.MaPhong);
              return (
                <div key={room.MaPhong} className={isSpecial ? 'col-span-2' : ''}>
                  <RoomCard room={room} onClick={() => openModal(room)} special={isSpecial} readOnly={viewOnly} />
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <RoomModal
        room={activeRoom}
        onClose={closeModal}
        onSave={handleSave}
        onToggleInspecting={handleToggleInspecting}
        staffList={staffList}
        account={account}
      />

      {aiSyncing && (
        <div className="fixed inset-0 bg-black/45 flex items-center justify-center p-4 z-50">
          <div className="bg-white w-full max-w-[380px] rounded-2xl p-5 text-center">
            <h4 className="font-bold mb-2">Đang đồng bộ AI</h4>
            <div className="w-9 h-9 border-4 border-slate-200 border-t-blue-600 rounded-full mx-auto my-3.5 animate-spin" />
            <div className="text-[13px] text-slate-500">{aiMessage}</div>
          </div>
        </div>
      )}
    </>
  );
}
