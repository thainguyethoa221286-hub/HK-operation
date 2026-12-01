'use client';

import { useEffect, useState } from 'react';
import { Search, Plus } from 'lucide-react';
import type { TaskChart, TaskChartCell, Room } from '@/lib/types';
import { getTaskCharts, createTaskChart, deleteTaskChart, updateTaskChartMeta, updateTaskCell, updateTaskChartShare, updateTaskChartStatus } from '@/lib/api';
import { ENG_NAME_KEY, formatDMYHM } from '@/lib/maintenanceNotes';
import TaskChartCard from './TaskChartCard';

const ACCOUNT_KEY = 'hk_pro_account';
type Tab = 'open' | 'archive';

/** Người thao tác: HK lấy từ tài khoản; Kỹ thuật lấy tên đã nhập trên máy, chưa có thì hỏi một lần */
function currentName(isEng: boolean): string {
  try {
    if (!isEng) {
      const acc = JSON.parse(localStorage.getItem(ACCOUNT_KEY) || 'null');
      return (acc?.hoTen || '').trim() || 'HK';
    }
    const saved = (localStorage.getItem(ENG_NAME_KEY) || '').trim();
    if (saved) return saved;
    const typed = (window.prompt('Nhập tên kỹ thuật để ghi nhận hoàn thành:') || '').trim();
    if (typed) localStorage.setItem(ENG_NAME_KEY, typed);
    return typed;
  } catch {
    return '';
  }
}

export default function TaskChartScreen({ rooms = [], viewerRole = 'Admin' }: { rooms?: Room[]; viewerRole?: string }) {
  // Kỹ thuật: chỉ thấy bảng HK đã mở cho Kỹ thuật; được tick, ghi chú, Hoàn thành; không xoá, không vào kho
  const isEng = viewerRole === 'KyThuat';
  const [charts, setCharts] = useState<TaskChart[]>([]);
  const [cells, setCells] = useState<TaskChartCell[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('open');
  const [search, setSearch] = useState('');
  const [archiveSearch, setArchiveSearch] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);

  const refresh = () => {
    getTaskCharts().then(({ charts, cells }) => {
      setCharts(charts);
      setCells(cells);
      setLoading(false);
    });
  };

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => clearInterval(timer);
  }, []);

  const visibleCharts = isEng ? charts.filter((c) => c.sharedEng) : charts;
  const openCharts = visibleCharts.filter((c) => !c.archivedAt);
  const archivedCharts = charts.filter((c) => !!c.archivedAt);
  const aq = archiveSearch.trim().toLowerCase();
  const filteredArchived = archivedCharts.filter((c) =>
    !aq || c.title.toLowerCase().includes(aq) || c.completedBy.toLowerCase().includes(aq) || c.completedAt.includes(aq) || c.archivedAt.includes(aq)
  );

  const showArchive = tab === 'archive' && !isEng;
  const activeSearch = showArchive ? archiveSearch : search;
  const setActiveSearch = showArchive ? setArchiveSearch : setSearch;

  const patchChart = (chartId: string, patch: Partial<TaskChart>) => {
    setCharts((prev) => prev.map((c) => (c.id === chartId ? { ...c, ...patch } : c)));
  };

  const saveStatus = async (chartId: string, changes: { completedAt?: string; completedBy?: string; archivedAt?: string }) => {
    patchChart(chartId, changes);
    const res = await updateTaskChartStatus(chartId, changes);
    if (!res.success) {
      window.alert('Chưa lưu được. Vui lòng thử lại.');
      refresh();
    }
  };

  const handleComplete = async (chartId: string) => {
    const who = currentName(isEng);
    if (!who) return;
    await saveStatus(chartId, { completedAt: formatDMYHM(new Date()), completedBy: who });
  };

  const handleUndoComplete = async (chartId: string) => {
    await saveStatus(chartId, { completedAt: '', completedBy: '' });
  };

  const handleArchive = async (chartId: string) => {
    await saveStatus(chartId, { archivedAt: formatDMYHM(new Date()) });
  };

  const handleRestore = async (chartId: string) => {
    setConfirmPurgeId(null);
    await saveStatus(chartId, { archivedAt: '' });
  };

  const handleAddChart = async () => {
    const title = newTitle.trim() || 'Task mới';
    setNewTitle('');
    const res = await createTaskChart(title);
    if (res.success && res.chart) {
      setCharts((prev) => [...prev, res.chart!]);
    }
  };

  // Xoá vĩnh viễn: chỉ HK, chỉ từ kho (đã có bước bấm hai lần)
  const handlePurge = async (chartId: string) => {
    setConfirmPurgeId(null);
    setCharts((prev) => prev.filter((c) => c.id !== chartId));
    setCells((prev) => prev.filter((c) => c.chartId !== chartId));
    await deleteTaskChart(chartId);
  };

  const handleDeleteChart = async (chartId: string) => {
    // Bước xác nhận đã nằm NGAY TRONG thẻ Task (TaskChartCard) — tới đây là đã xác nhận xoá
    setCharts((prev) => prev.filter((c) => c.id !== chartId));
    setCells((prev) => prev.filter((c) => c.chartId !== chartId));
    await deleteTaskChart(chartId);
  };

  const handleUpdateMeta = async (chartId: string, title: string, palette: number) => {
    setCharts((prev) => prev.map((c) => (c.id === chartId ? { ...c, title, palette: palette as 1 | 2 | 3 } : c)));
    await updateTaskChartMeta(chartId, title, palette);
  };

  const handleToggleShare = async (chartId: string, shared: boolean) => {
    setCharts((prev) => prev.map((c) => (c.id === chartId ? { ...c, sharedEng: shared } : c)));
    await updateTaskChartShare(chartId, shared);
  };

  const handleUpdateCell = async (chartId: string, maPhong: string, checked: boolean, note: string) => {
    setCells((prev) => {
      const idx = prev.findIndex((c) => c.chartId === chartId && c.maPhong === maPhong);
      if (idx === -1) return [...prev, { chartId, maPhong, checked, note }];
      const next = [...prev];
      next[idx] = { chartId, maPhong, checked, note };
      return next;
    });
    await updateTaskCell(chartId, maPhong, checked, note);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-[19px] font-bold">Task / Nhiệm vụ</h1>
      </div>

      {/* Chuyển tab: đang làm / kho lưu trữ (chỉ HK) */}
      {!isEng && (
        <div className="inline-flex rounded-xl bg-slate-100 p-1 mb-4">
          <button
            onClick={() => setTab('open')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition ${tab === 'open' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            Đang làm ({openCharts.length})
          </button>
          <button
            onClick={() => setTab('archive')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition ${tab === 'archive' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            Kho lưu trữ ({archivedCharts.length})
          </button>
        </div>
      )}

      {/* Hàng tìm kiếm & thêm task */}
      <div className="flex flex-col sm:flex-row gap-2.5 mb-5">
        <div className="flex-1 flex items-center gap-2 border border-slate-200 rounded-xl px-3.5 min-h-[44px] bg-white">
          <Search className="w-4 h-4 text-slate-400 flex-shrink-0" />
          <input
            value={activeSearch}
            onChange={(e) => setActiveSearch(e.target.value)}
            placeholder={showArchive ? 'Tìm theo tên task, người hoàn thành hoặc ngày...' : 'Search by room...'}
            className="flex-1 text-sm outline-none bg-transparent"
          />
        </div>
        {!isEng && !showArchive && <div className="flex items-center gap-2">
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Tên task mới..."
            className="text-sm border border-slate-200 rounded-xl px-3.5 min-h-[44px] bg-white outline-none flex-1 min-w-0 sm:w-60"
          />
          <button
            onClick={handleAddChart}
            className="flex items-center gap-1.5 bg-emerald-600 text-white font-extrabold text-[13px] rounded-xl px-4 min-h-[44px] whitespace-nowrap shadow-[0_6px_14px_-8px_rgba(5,150,105,0.8)]"
          >
            <Plus className="w-4 h-4" /> THÊM TASK MỚI
          </button>
        </div>}
      </div>

      {/* Chú thích chấm tình trạng phòng + nhãn NOTED */}
      {!showArchive && (
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[12px] text-slate-500 -mt-2 mb-4">
          <span className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-red-500" />Phòng dơ</span>
          <span className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-blue-500" />Đang dọn</span>
          <span className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-amber-400" />Phòng sạch</span>
          <span className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-emerald-500" />Đã kiểm tra</span>
          <span className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-slate-400" />OOO</span>
          <span className="flex items-center gap-1.5"><b className="text-[9px] font-extrabold tracking-wider text-orange-600 bg-orange-50 border border-orange-200 rounded-md px-1.5 py-0.5">NOTED</b>Có ghi chú</span>
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-400 text-center py-10">Đang tải...</div>
      ) : showArchive ? (
        filteredArchived.length === 0 ? (
          <div className="text-sm text-slate-400 text-center py-10">Kho trống. Task đã hoàn thành và được lưu kho sẽ nằm ở đây.</div>
        ) : (
          <div className="space-y-5">
            {filteredArchived.map((chart) => (
              <div key={chart.id}>
                <TaskChartCard
                  chart={chart}
                  cells={cells.filter((c) => c.chartId === chart.id)}
                  search=""
                  rooms={rooms}
                  readOnly
                  canDelete={false}
                  onDelete={() => {}}
                  onUpdateMeta={() => {}}
                  onUpdateCell={() => {}}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 mt-2 px-1">
                  <span className="text-[12px] text-slate-500">Lưu kho lúc {chart.archivedAt}</span>
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleRestore(chart.id)}
                      className="text-[12px] font-extrabold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl px-3 min-h-[36px]"
                    >
                      Khôi phục
                    </button>
                    {confirmPurgeId === chart.id ? (
                      <button
                        onClick={() => handlePurge(chart.id)}
                        className="text-[12px] font-extrabold text-white bg-red-600 rounded-xl px-3 min-h-[36px]"
                      >
                        Bấm lần nữa để xoá vĩnh viễn
                      </button>
                    ) : (
                      <button
                        onClick={() => setConfirmPurgeId(chart.id)}
                        className="text-[12px] font-extrabold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 min-h-[36px]"
                      >
                        Xoá vĩnh viễn
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : openCharts.length === 0 ? (
        <div className="text-sm text-slate-400 text-center py-10">
          {isEng ? 'Chưa có bảng Task nào được HK mở cho Kỹ thuật.' : 'Chưa có bảng Task nào — bấm "THÊM TASK MỚI" để tạo bảng đầu tiên.'}
        </div>
      ) : (
        <div className="space-y-5">
          {openCharts.map((chart) => (
            <TaskChartCard
              key={chart.id}
              chart={chart}
              cells={cells.filter((c) => c.chartId === chart.id)}
              search={search}
              rooms={rooms}
              readOnly={false}
              canDelete={!isEng}
              onToggleShare={isEng ? undefined : (shared) => handleToggleShare(chart.id, shared)}
              onComplete={() => handleComplete(chart.id)}
              onUndoComplete={isEng ? undefined : () => handleUndoComplete(chart.id)}
              onArchive={isEng ? undefined : () => handleArchive(chart.id)}
              onDelete={() => handleDeleteChart(chart.id)}
              onUpdateMeta={(title, palette) => handleUpdateMeta(chart.id, title, palette)}
              onUpdateCell={(maPhong, checked, note) => handleUpdateCell(chart.id, maPhong, checked, note)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
