"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "../../lib/supabase";
import AssetOverviewCard from "./components/AssetOverviewCard";
import FundTabs from "./components/FundTabs";
import HoldingCard from "./components/HoldingCard";
import AddHoldingModal from "./components/AddHoldingModal";
import UpdateCashModal from "./components/UpdateCashModal";
import CashBanner from "./components/CashBanner";
import FundCalendar from "./components/FundCalendar";

// ★ 逻辑顺序，用于支持滑动
const LOGICAL_TABS = ["calendar", "all", "fund", "stock"];
const CACHE_KEY = "cache_funds_page_v4"; // ★ 升级缓存，强制拉取最新数据

export default function FundsPage() {
  const [mounted, setMounted] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false); 
  
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window !== "undefined") {
      return sessionStorage.getItem("funds_view_tab") || "all";
    }
    return "all";
  });

  const [data, setData] = useState<any[]>(() => {
    if (typeof window !== "undefined") {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) return JSON.parse(cached).data || [];
    }
    return [];
  });
  
  const [cashAmount, setCashAmount] = useState(() => {
    if (typeof window !== "undefined") {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) return JSON.parse(cached).cashAmount || 0;
    }
    return 0;
  });
  
  const [historyMap, setHistoryMap] = useState<Record<string, any[]>>(() => {
    if (typeof window !== "undefined") {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) return JSON.parse(cached).historyMap || {};
    }
    return {};
  });

  const [loading, setLoading] = useState(() => {
    if (typeof window !== "undefined") return !localStorage.getItem(CACHE_KEY);
    return true;
  });
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCashModalOpen, setIsCashModalOpen] = useState(false);

  const userId = typeof window !== "undefined" ? localStorage.getItem("user_id") : null;
  const hasRestoredScroll = useRef(false);
  const touchStartRef = useRef<{ x: number, y: number } | null>(null);

  const fetchData = async () => {
    if (!userId) return;
    
    const { data: res, error } = await supabase
      .from("fund_stock_holdings")
      .select(`
        id, shares, cost_price, avg_cost, status,
        fund_stocks ( id, code, name, type, current_price, prev_price, nav_date )
      `)
      .eq("user_id", userId)
      .eq("status", "active");

    if (!error && res) {
      let cash = 0;
      let hasCash = false;
      const others: any[] = [];
      
      res.forEach((h: any) => {
        const fs = Array.isArray(h.fund_stocks) ? h.fund_stocks[0] : h.fund_stocks;
        if (fs?.type === "cash") {
          cash = Number(fs.current_price || 0);
          hasCash = true;
        } else {
          others.push(h);
        }
      });

      const productIds = others.map((h: any) => {
        const fs = Array.isArray(h.fund_stocks) ? h.fund_stocks[0] : h.fund_stocks;
        return fs?.id;
      }).filter(Boolean);

      let newHistoryMap: Record<string, any[]> = {};
      if (productIds.length > 0) {
        // ★ 核心修复：改成 descending: false（从新到老），防止 limit 把最新数据截断
        const { data: navs } = await supabase
          .from("fund_stock_history")
          .select("product_id, nav_date, price")
          .in("product_id", productIds)
          .order("nav_date", { ascending: false }) // 拿最新的
          .limit(10000);

        if (navs) {
          // 拿完之后，再反转回从老到新，方便后续计算
          const sortedNavs = [...navs].reverse();
          sortedNavs.forEach((n: any) => {
            if (!newHistoryMap[n.product_id]) newHistoryMap[n.product_id] = [];
            newHistoryMap[n.product_id].push({ date: n.nav_date, price: Number(n.price) });
          });
        }
      }

      setCashAmount(hasCash ? cash : 0);
      setData(others);
      setHistoryMap(newHistoryMap);
      setLoading(false);

      localStorage.setItem(CACHE_KEY, JSON.stringify({
        data: others,
        cashAmount: hasCash ? cash : 0,
        historyMap: newHistoryMap
      }));
    } else {
      setLoading(false);
    }
  };

  useEffect(() => {
    setMounted(true);
    fetchData(); 
  }, [userId]);

  useEffect(() => {
    sessionStorage.setItem("funds_view_tab", activeTab);
  }, [activeTab]);

  useEffect(() => {
    const handleScroll = () => {
      if (hasRestoredScroll.current && activeTab !== "calendar") { 
        sessionStorage.setItem("funds_view_scroll", window.scrollY.toString());
      }
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [activeTab]);

  useEffect(() => {
    if (loading || hasRestoredScroll.current || activeTab === "calendar") return;
    const savedScroll = sessionStorage.getItem("funds_view_scroll");
    if (savedScroll) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.scrollTo({ top: parseInt(savedScroll, 10), behavior: "instant" });
          setTimeout(() => { hasRestoredScroll.current = true; }, 100);
        });
      });
    } else {
      hasRestoredScroll.current = true;
    }
  }, [loading, activeTab]);

  const handleTabChange = (key: string) => {
    setActiveTab(key);
    sessionStorage.setItem("funds_view_scroll", "0");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const dx = touchStartRef.current.x - e.changedTouches[0].clientX;
    const dy = touchStartRef.current.y - e.changedTouches[0].clientY;
    touchStartRef.current = null;

    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      // ★ 核心修改：基于 LOGICAL_TABS 数组的索引进行滑动切换
      const currentIndex = LOGICAL_TABS.indexOf(activeTab);
      
      if (dx > 0 && currentIndex < LOGICAL_TABS.length - 1) {
        // 向左滑（dx > 0），去下一个 Tab (例如 日历 -> 全部)
        handleTabChange(LOGICAL_TABS[currentIndex + 1]);
      } else if (dx < 0 && currentIndex > 0) {
        // 向右滑（dx < 0），去上一个 Tab (例如 全部 -> 日历)
        handleTabChange(LOGICAL_TABS[currentIndex - 1]);
      }
    }
  };

  const handleRefreshStocks = async () => {
    setIsRefreshing(true);
    try {
      await fetch('/api/sync-stocks', { method: 'POST' });
      await fetchData(); 
    } catch (err) {
      alert("行情刷新失败，请检查网络");
    } finally {
      setIsRefreshing(false);
    }
  };

  const stats = useMemo(() => {
    let fundValue = 0, fundProfit = 0;
    let stockValue = cashAmount, stockProfit = 0; 

    data.forEach((item) => {
      const fs = Array.isArray(item.fund_stocks) ? item.fund_stocks[0] : item.fund_stocks;
      if (!fs) return;
      
      const currentPrice = Number(fs.current_price || 0);
      const shares = Number(item.shares || 0);
      const costPrice = Number(item.avg_cost || item.cost_price || 0);
      const type = fs.type;
      
      const marketValue = shares * currentPrice;
      const totalCost = shares * costPrice;
      const profit = marketValue - totalCost;

      if (type === "fund") {
        fundValue += marketValue;
        fundProfit += profit;
      } else {
        stockValue += marketValue;
        stockProfit += profit;
      }
    });

    return {
      totalAssets: fundValue + stockValue,
      fund: { value: fundValue, profit: fundProfit },
      stock: { value: stockValue, profit: stockProfit },
    };
  }, [data, cashAmount]);

  const filteredData = useMemo(() => {
    if (activeTab === "all" || activeTab === "calendar") return data;
    return data.filter((d) => {
      const fs = Array.isArray(d.fund_stocks) ? d.fund_stocks[0] : d.fund_stocks;
      return fs?.type === activeTab;
    });
  }, [data, activeTab]);

  if (!mounted) return <div className="min-h-screen bg-slate-50" />;

  return (
    <div 
      className="min-h-screen pb-24 bg-slate-50 relative"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div className="container mx-auto px-5 pt-8 max-w-3xl">
        
        <div className="flex items-stretch justify-between mb-5">
          <div>
            <div className="text-[22px] font-bold tracking-tight text-slate-900">基金 / 股票</div>
            <div className="text-[12px] text-slate-400 mt-0.5">资产配置 · 收益透视</div>
          </div>
          <button 
            onClick={handleRefreshStocks} 
            disabled={isRefreshing}
            className="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center active:scale-90 transition-all shadow-sm disabled:opacity-50"
          >
            <svg className={`w-4 h-4 text-slate-500 ${isRefreshing ? "animate-spin" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </button>
        </div>

        <AssetOverviewCard stats={stats} />
        
        <div className="flex items-center gap-2 mb-6">
          
          {/* 左侧：日历胶囊 */}
          <button 
            onClick={() => handleTabChange("calendar")}
            className={`flex flex-col items-center justify-center px-3 py-1.5 rounded-2xl cursor-pointer active:scale-95 transition-all flex-shrink-0 h-full min-h-[42px] border ${
              activeTab === "calendar" 
                ? "bg-slate-900 border-slate-900 text-amber-400 shadow-md shadow-slate-900/20" 
                : "bg-white/90 backdrop-blur-md border-white/60 shadow-sm text-slate-600 hover:bg-white"
            }`}
          >
            <span className={`text-[9px] font-medium leading-tight mb-0.5 ${activeTab === "calendar" ? "text-amber-400/80" : "text-slate-500"}`}>视图</span>
            <span className="text-[12px] font-bold leading-tight flex items-center gap-1">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                <rect x="3" y="5" width="18" height="16" rx="2.5" />
                <path d="M3 10h18M8 3v4M16 3v4" strokeLinecap="round" />
              </svg>
              日历
            </span>
          </button>

          {/* 中间：全部/基金/股票 Tabs */}
          <div className="flex-1 min-w-0">
            <FundTabs activeTab={activeTab} onTabChange={handleTabChange} />
          </div>

          {/* 右侧：可用金额胶囊 */}
          <CashBanner amount={cashAmount} onEdit={() => setIsCashModalOpen(true)} />
          
        </div>

        {activeTab === "calendar" ? (
          <FundCalendar 
            data={data} 
            historyMap={historyMap} 
            activeTab="all"
          />
        ) : (
          <div className="space-y-3">
            {loading ? (
              <div className="text-center py-10 text-slate-400 text-sm animate-pulse">加载中...</div>
            ) : filteredData.length === 0 ? (
              <div className="bg-white/80 backdrop-blur rounded-3xl p-16 flex flex-col items-center justify-center text-slate-300 shadow-sm border border-white">
                <div className="text-sm font-medium text-slate-500 mb-1">暂无持仓数据</div>
                <div className="text-xs">点击右下角 + 号添加</div>
              </div>
            ) : (
              filteredData.map((item) => {
                const fs = Array.isArray(item.fund_stocks) ? item.fund_stocks[0] : item.fund_stocks;
                if (!fs) return null;
                return <HoldingCard key={item.id} item={item} history={historyMap[fs.id] || []} />;
              })
            )}
          </div>
        )}
      </div>

      {activeTab !== "calendar" && (
        <button onClick={() => setIsModalOpen(true)} className="fixed z-40 flex items-center justify-center w-14 h-14 rounded-full bg-slate-900 text-white shadow-xl shadow-slate-900/30 active:scale-90 transition-all duration-300" style={{ bottom: "calc(100px + env(safe-area-inset-bottom))", right: "20px" }}>
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
        </button>
      )}

      <AddHoldingModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} userId={userId} onSuccess={fetchData} />
      <UpdateCashModal isOpen={isCashModalOpen} onClose={() => setIsCashModalOpen(false)} userId={userId} currentAmount={cashAmount} onSuccess={fetchData} />
    </div>
  );
}