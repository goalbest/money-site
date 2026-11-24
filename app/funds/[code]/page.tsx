"use client";

import { useState, useEffect, useCallback } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { supabase } from "../../../lib/supabase";
import TradeModal from "../components/TradeModal";

export default function AssetDetailPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const code = params?.code as string;
  const type = searchParams?.get("type") || "fund";

  const CACHE_KEY = `cache_asset_detail_v5_${code}`; // 升级缓存强制刷新

  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  
  const [isTradeModalOpen, setIsTradeModalOpen] = useState(false);
  const [tradeType, setTradeType] = useState<"buy" | "sell">("buy");
  const [editingTx, setEditingTx] = useState<any>(null);
  const [transactions, setTransactions] = useState<any[]>([]);

  const [data, setData] = useState<any>(() => {
    if (typeof window !== "undefined") {
      const c = localStorage.getItem(CACHE_KEY);
      if (c) return JSON.parse(c).data || null;
    }
    return null;
  });

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      setLoading(!localStorage.getItem(CACHE_KEY));
    }
  }, [CACHE_KEY]);

  const load = useCallback(async () => {
    if (!mounted || !code) return;
    const userId = localStorage.getItem("user_id");

    try {
      const { data: stock } = await supabase.from("fund_stocks").select("*").eq("code", code).maybeSingle();
      if (!stock) { setLoading(false); return; }

      // 1. 拉取所有流水
      let txs: any[] = [];
      if (userId) {
        const { data: txData } = await supabase.from("fund_stock_transactions")
          .select("*")
          .eq("user_id", userId)
          .eq("product_id", stock.id)
          .order("trade_date", { ascending: true })
          .order("id", { ascending: true });
        txs = txData || [];
        setTransactions([...txs].reverse()); 
      }

      // 2. 根据流水重算份额
      let totalShares = 0;
      let netCashFlow = 0;

      txs.forEach((tx) => {
        const txShares = Number(tx.shares);
        const txAmount = Number(tx.amount);
        const txFee = Number(tx.fee || 0);

        if (tx.type === "buy") {
          netCashFlow += (txAmount + txFee); 
          totalShares += txShares;
        } else if (tx.type === "sell" || tx.type === "close") {
          netCashFlow -= (txAmount - txFee); 
          totalShares -= txShares;
        }
      });

      let holding = {
        shares: totalShares,
        cost_price: totalShares > 0 ? netCashFlow / totalShares : 0,
        avg_cost: totalShares > 0 ? netCashFlow / totalShares : 0,
        status: totalShares > 0 ? "active" : "closed"
      };

      // 3. ★ 核心逻辑：如果数据库已有记录且股数匹配，直接强行采用数据库里修正过的成本
      if (userId) {
        const { data: existingHolding } = await supabase.from("fund_stock_holdings")
          .select("*")
          .eq("user_id", userId)
          .eq("product_id", stock.id)
          .maybeSingle();

        if (existingHolding && existingHolding.shares === totalShares) {
          holding.cost_price = existingHolding.cost_price;
          holding.avg_cost = existingHolding.avg_cost;
        } else {
          // 如果数据库没记录或股数不对，把算出来的结果写进去
          await supabase.from("fund_stock_holdings").upsert({
            user_id: userId,
            product_id: stock.id,
            shares: holding.shares,
            cost_price: holding.cost_price,
            avg_cost: holding.avg_cost,
            status: holding.shares > 0 ? "active" : "closed"
          }, { onConflict: "user_id,product_id" });
        }
      }

      const newData = { ...stock, holding };
      setData(newData);
      setLoading(false);

      localStorage.setItem(CACHE_KEY, JSON.stringify({ data: newData }));
    } catch (error) {
      console.error("加载失败:", error);
      setLoading(false);
    }
  }, [code, mounted, CACHE_KEY]);

  useEffect(() => {
    load();
  }, [load]);

  if (!mounted || (loading && !data)) return <div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-400 text-sm animate-pulse">加载中...</div>;
  if (!data) return <div className="min-h-screen flex items-center justify-center text-slate-500">未找到该产品</div>;

  const p = data;
  const h = data.holding;
  const hasHolding = !!h && Number(h.shares) > 0;
  const currentPrice = Number(p.current_price || 0);
  const prevPrice = Number(p.prev_price || currentPrice);
  const shares = Number(h?.shares || 0);
  const costPrice = Number(h?.avg_cost || h?.cost_price || 0);
  
  const marketValue = hasHolding ? shares * currentPrice : 0;
  const totalCost = hasHolding ? shares * costPrice : 0; 
  const profit = marketValue - totalCost; 
  const todayProfit = hasHolding ? (currentPrice - prevPrice) * shares : 0;
  const changePercent = prevPrice > 0 ? ((currentPrice - prevPrice) / prevPrice) * 100 : 0;

  return (
    <div className="min-h-screen bg-slate-50 pb-28">
      {/* 顶部导航 */}
      <div className="bg-white px-5 pt-12 pb-4 sticky top-0 z-30 shadow-sm flex items-center gap-3">
        <button onClick={() => router.back()} className="w-8 h-8 flex items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
        </button>
        <div>
          <div className="text-[16px] font-bold text-slate-900 leading-tight">{p.name}</div>
          <div className="text-[11px] text-slate-400 font-mono">{p.code}</div>
        </div>
      </div>

      <div className="container mx-auto px-4 mt-4 max-w-3xl space-y-4">
        
        {/* 顶部数据卡片 (干净清爽，没有图表) */}
        <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-100 flex flex-col items-center justify-center pt-6">
          <div className="text-[12px] text-slate-500 mb-1 flex items-center gap-2">
            {type === "stock" ? "当前股价（元）" : "最新净值（元）"}
            <span className="text-[10px] text-slate-400 bg-slate-50 px-1.5 py-0.5 rounded">{p.nav_date}</span>
          </div>
          
          <div className={`text-[40px] font-mono font-bold leading-none mb-2 tracking-tight ${type === "stock" ? (changePercent > 0 ? "text-red-500" : changePercent < 0 ? "text-green-500" : "text-slate-900") : "text-slate-900"}`}>
            {currentPrice.toFixed(type === "stock" ? 2 : 4)}
          </div>
          
          {type === "stock" && (
            <div className={`text-[13px] font-mono font-bold mb-4 ${changePercent > 0 ? "text-red-500" : changePercent < 0 ? "text-green-500" : "text-slate-500"}`}>
              {changePercent > 0 ? "+" : ""}{changePercent.toFixed(2)}%
            </div>
          )}

          {hasHolding && (
            <div className="w-full mt-2">
              <div className="grid grid-cols-3 gap-2 w-full pt-4 border-t border-slate-100">
                <div className="text-center">
                  <div className="text-[11px] text-slate-400 mb-1">持仓成本</div>
                  <div className="font-mono font-medium text-[14px] text-slate-700">
                    {costPrice.toFixed(type === "stock" ? 3 : 4)}
                  </div>
                </div>
                <div className="text-center border-x border-slate-100">
                  <div className="text-[11px] text-slate-400 mb-1">{type === "stock" ? "持仓股数" : "持仓份额"}</div>
                  <div className="font-mono font-medium text-[14px] text-slate-700">
                    {shares.toLocaleString("zh-CN", { minimumFractionDigits: 2 })}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[11px] text-slate-400 mb-1">持仓金额</div>
                  <div className="font-mono font-bold text-[14px] text-slate-900">
                    {marketValue.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>
              </div>
              
              <div className="grid grid-cols-2 gap-4 w-full pt-4 mt-2 border-t border-slate-100/60 bg-slate-50/50 rounded-xl py-2">
                <div className="text-center">
                  <div className="text-[11px] text-slate-400 mb-1">今日盈亏</div>
                  <div className={`font-mono font-bold text-[15px] ${todayProfit > 0 ? "text-red-500" : todayProfit < 0 ? "text-green-500" : "text-slate-800"}`}>
                    {todayProfit > 0 ? "+" : ""}{todayProfit.toFixed(2)}
                  </div>
                </div>
                <div className="text-center border-l border-slate-100">
                  <div className="text-[11px] text-slate-400 mb-1">累计盈亏</div>
                  <div className={`font-mono font-bold text-[15px] ${profit > 0 ? "text-red-500" : profit < 0 ? "text-green-500" : "text-slate-800"}`}>
                    {profit > 0 ? "+" : ""}{profit.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 交易明细卡片 */}
        <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-100">
          <div className="text-[15px] font-bold text-slate-900 mb-3">交易明细</div>
          {transactions.length === 0 ? (
            <div className="text-center text-slate-400 text-xs py-4">暂无交易记录</div>
          ) : (
            <div className="space-y-3">
              {transactions.map((tx) => {
                const isBuy = tx.type === "buy";
                return (
                  <div 
                    key={tx.id} 
                    onClick={() => { setEditingTx(tx); setIsTradeModalOpen(true); }}
                    className="flex items-center justify-between py-2 border-b border-slate-50 last:border-0 cursor-pointer hover:bg-slate-50/50 transition-colors"
                  >
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${isBuy ? "bg-rose-50 text-rose-600" : "bg-emerald-50 text-emerald-600"}`}>
                          {isBuy ? "买入" : "卖出"}
                        </span>
                        <span className="text-[13px] font-medium text-slate-800">{tx.shares} 股</span>
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">{tx.trade_date}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[13px] font-mono font-bold text-slate-900">¥{Number(tx.amount).toFixed(2)}</div>
                      <div className="text-[10px] text-slate-400">成交价 {Number(tx.price).toFixed(2)}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 底部悬浮操作栏 */}
      <div className="fixed bottom-0 left-0 right-0 bg-white/90 backdrop-blur-xl border-t border-slate-200 pt-3 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 max-w-3xl mx-auto flex gap-3 h-[calc(60px+env(safe-area-inset-bottom))]">
        <button 
          onClick={() => { setEditingTx(null); setTradeType("sell"); setIsTradeModalOpen(true); }}
          className="flex-1 h-full flex items-center justify-center bg-slate-100 text-slate-700 font-bold rounded-2xl active:scale-95 transition-all text-[15px]"
        >
          卖出
        </button>
        <button 
          onClick={() => { setEditingTx(null); setTradeType("buy"); setIsTradeModalOpen(true); }}
          className="flex-1 h-full flex items-center justify-center bg-gradient-to-r from-rose-500 to-red-500 text-white font-bold rounded-2xl shadow-lg shadow-rose-500/30 active:scale-95 transition-all text-[15px]"
        >
          买入 / 加仓
        </button>
      </div>

      {/* 交易弹窗 */}
      <TradeModal 
        isOpen={isTradeModalOpen}
        onClose={() => setIsTradeModalOpen(false)}
        userId={typeof window !== "undefined" ? localStorage.getItem("user_id") : null}
        product={data}
        holding={data.holding}
        tradeType={tradeType}
        onSuccess={load}
        editingTx={editingTx}
      />
    </div>
  );
}