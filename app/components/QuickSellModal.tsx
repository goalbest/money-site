"use client";

import { useState, useEffect, useMemo } from "react";
import { supabase } from "../../lib/supabase";

export default function QuickSellModal({
  open, onClose, productId, productName, holding, navList = [], onSuccess
}: {
  open: boolean;
  onClose: () => void;
  productId: number;
  productName: string;
  holding: any;
  navList?: any[];
  onSuccess: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [shares, setShares] = useState("");
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [currentNav, setCurrentNav] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const maxShares = Number(holding?.shares || 0);

  const sortedNavs = useMemo(() => {
    if (!navList) return [];
    return [...navList]
      .filter(n => n.nav_date && n.unit_nav !== null)
      .sort((a, b) => new Date(a.nav_date).getTime() - new Date(b.nav_date).getTime());
  }, [navList]);

  useEffect(() => {
    if (open) {
      setAmount(""); setShares("");
      setDate(new Date().toISOString().split("T")[0]);
    }
  }, [open]);

  // 自动匹配日期净值
  useEffect(() => {
    if (!date || sortedNavs.length === 0) return;
    
    let matchedNav = 1;
    for (let i = sortedNavs.length - 1; i >= 0; i--) {
      if (sortedNavs[i].nav_date <= date) {
        matchedNav = Number(sortedNavs[i].unit_nav);
        break;
      }
    }
    setCurrentNav(matchedNav);
  }, [date, sortedNavs]);

  const handleSharesChange = (val: string) => {
    setShares(val);
    const num = Number(val);
    setAmount(num > 0 && currentNav > 0 ? (num * currentNav).toFixed(2) : "");
  };

  const handleAmountChange = (val: string) => {
    setAmount(val);
    const num = Number(val);
    setShares(num > 0 && currentNav > 0 ? (num / currentNav).toFixed(4) : "");
  };

  const handleQuickAll = () => {
    setShares(maxShares.toString());
    setAmount((maxShares * currentNav).toFixed(2));
  };
  const handleQuickHalf = () => {
    const half = maxShares / 2;
    setShares(half.toFixed(4));
    setAmount((half * currentNav).toFixed(2));
  };

  const handleSave = async () => {
    // ★ 核心修复 2：防崩溃检查，防止 undefined 报错
    if (!productId) return alert("产品信息异常，请刷新页面");
    if (!holding || !holding.id) return alert("未找到持仓信息");
    
    const userId = localStorage.getItem("user_id");
    if (!userId) return alert("请先登录");

    const sellAmount = Number(amount);
    const sellShares = Number(shares);
    if (sellShares <= 0 || sellAmount <= 0) return alert("份额或金额无效");
    if (sellShares > maxShares) return alert("赎回份额超过持仓上限");

    setIsSubmitting(true);
    try {
      // 1. 记录流水
      const { error: txErr } = await supabase.from("transactions").insert({
        user_id: userId,
        product_id: productId,
        type: "sell",
        amount: sellAmount,
        shares: sellShares,
        price: currentNav,
        trade_date: date,
        note: "赎回"
      });
      if (txErr) throw new Error(txErr.message);

      // 2. 更新持仓
      const newShares = maxShares - sellShares;
      await supabase.from("user_holdings").update({
        shares: newShares,
        holding_amount: Math.max(0, Number(holding.holding_amount || 0) - sellAmount),
        purchase_amount: Math.max(0, Number(holding.purchase_amount || 0) - sellAmount), // 简单成本扣除，以实际算法为准
        status: newShares <= 0 ? "closed" : "active"
      }).eq("id", holding.id); // 这里如果 holding.id 为空，上面已经拦截了

      onSuccess();
      onClose();
    } catch (err: any) {
      alert("保存失败: " + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center sm:px-6">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm animate-fade-in" onClick={onClose} />
      <div className="relative bg-white w-full max-w-md rounded-t-[32px] sm:rounded-[32px] p-6 animate-slide-up border border-white/50 shadow-2xl">
        <div className="flex justify-between items-center mb-5">
          <div>
            <h3 className="text-[17px] font-bold text-slate-900 mb-1">赎回</h3>
            <p className="text-[12px] text-slate-500 truncate">{productName}</p>
          </div>
        </div>
        
        <div className="space-y-4">
          <div className="bg-slate-50 rounded-xl p-3 text-[12px] text-slate-500">
            可赎回 {maxShares.toFixed(4)} 份
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1.5">赎回日期</label>
              <input type="date" value={date} onChange={e => setDate(e.target.value)} className="w-full px-3 py-2.5 text-[13px] rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1.5">赎回净值</label>
              <div className="w-full px-3 py-2.5 text-[15px] font-mono text-slate-500 rounded-xl bg-slate-100 border-none">
                {currentNav.toFixed(4)}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 mb-1.5">赎回份额</label>
            <input type="number" value={shares} onChange={e => handleSharesChange(e.target.value)} placeholder="0.0000" className="w-full px-3 py-2.5 text-[15px] font-bold font-mono rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" />
            <div className="flex gap-2 mt-2">
              <button onClick={handleQuickAll} className="px-3 py-1 text-[11px] bg-purple-50 text-purple-600 rounded-lg active:scale-95 transition-all">全部赎回</button>
              <button onClick={handleQuickHalf} className="px-3 py-1 text-[11px] bg-purple-50 text-purple-600 rounded-lg active:scale-95 transition-all">赎回一半</button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 mb-1.5">预计赎回金额（元）</label>
            <input type="number" value={amount} onChange={e => handleAmountChange(e.target.value)} placeholder="0.00" className="w-full px-3 py-2.5 text-[15px] font-bold font-mono rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" />
          </div>
        </div>

        <div className="flex gap-2 mt-8">
          <button disabled={isSubmitting} onClick={onClose} className="flex-1 py-3.5 bg-slate-100 text-slate-600 font-medium rounded-2xl active:scale-95 transition-all">取消</button>
          <button disabled={isSubmitting} onClick={handleSave} className="flex-[2] py-3.5 bg-amber-500 text-white rounded-2xl font-bold active:scale-95 transition-all shadow-md shadow-amber-500/20">
            {isSubmitting ? "提交中..." : "确认赎回"}
          </button>
        </div>
      </div>
    </div>
  );
}