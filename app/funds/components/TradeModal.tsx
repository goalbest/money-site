"use client";

import { useState, useEffect } from "react";
import { supabase } from "../../../lib/supabase";

export default function TradeModal({
  isOpen, onClose, userId, product, holding, tradeType, onSuccess
}: {
  isOpen: boolean;
  onClose: () => void;
  userId: string | null;
  product: any;
  holding: any;
  tradeType: "buy" | "sell";
  onSuccess: () => void;
}) {
  const [type, setType] = useState<"buy" | "sell">("buy");
  const [shares, setShares] = useState("");
  const [price, setPrice] = useState("");
  const [fee, setFee] = useState("");
  // ★ 新增：交易日期状态，默认今天
  const [tradeDate, setTradeDate] = useState(new Date().toISOString().split("T")[0]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setType(tradeType);
      setShares("");
      setPrice(product?.current_price?.toString() || "");
      setFee("");
      setTradeDate(new Date().toISOString().split("T")[0]); // 每次打开重置为今天
    }
  }, [isOpen, tradeType, product]);

  if (!isOpen) return null;

  const handleSubmit = async () => {
    if (!product || !userId) return;
    const numShares = Number(shares);
    const numPrice = Number(price);
    const numFee = Number(fee || 0);

    if (!numShares || numShares <= 0) return alert("请输入正确的股数/份额");
    if (!numPrice || numPrice <= 0) return alert("请输入正确的价格");
    if (!tradeDate) return alert("请选择交易日期");

    if (type === "sell" && (!holding || numShares > Number(holding.shares))) {
      return alert("持仓股数不足，无法卖出");
    }

    setIsSubmitting(true);
    try {
      const amount = numShares * numPrice;
      
      const { data: currentHold } = await supabase
        .from("fund_stock_holdings")
        .select("*")
        .eq("user_id", userId)
        .eq("product_id", product.id)
        .maybeSingle();

      let newShares = Number(currentHold?.shares || 0);
      let newAvgCost = Number(currentHold?.avg_cost || currentHold?.cost_price || 0);

      if (type === "buy") {
        const totalCostBefore = newShares * newAvgCost;
        const totalCostAfter = totalCostBefore + amount + numFee;
        newShares += numShares;
        newAvgCost = newShares > 0 ? totalCostAfter / newShares : 0;
      } else {
        const totalCostBefore = newShares * newAvgCost;
        const totalCostAfter = totalCostBefore - amount + numFee;
        newShares -= numShares;
        newAvgCost = newShares > 0 ? totalCostAfter / newShares : 0;
        if (newAvgCost < 0) newAvgCost = 0;
      }

      const { error: holdErr } = await supabase.from("fund_stock_holdings").upsert({
        user_id: userId,
        product_id: product.id,
        shares: newShares,
        cost_price: newAvgCost,
        avg_cost: newAvgCost,
        status: newShares > 0 ? "active" : "closed"
      }, { onConflict: "user_id,product_id" });

      if (holdErr) throw new Error("更新持仓失败：" + holdErr.message);

      // ★ 写入流水表，使用用户选择的 tradeDate
      const { error: txErr } = await supabase.from("fund_stock_transactions").insert({
        user_id: userId,
        product_id: product.id,
        type: type,
        shares: numShares,
        price: numPrice,
        amount: amount,
        fee: numFee,
        trade_date: tradeDate
      });

      if (txErr) throw new Error("写入流水失败：" + txErr.message);

      onSuccess();
      onClose();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center sm:px-6">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm animate-fade-in" onClick={onClose} />
      <div className="relative bg-white w-full max-w-md rounded-t-[32px] sm:rounded-[32px] p-6 animate-slide-up border border-white/50 shadow-2xl">
        <div className="flex justify-between items-center mb-5">
          <div>
            <div className="text-[17px] font-bold text-slate-900">{type === "buy" ? "买入" : "卖出"} {product?.name}</div>
            <div className="text-[11px] text-slate-400 font-mono mt-0.5">{product?.code}</div>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-slate-400">当前持仓</div>
            <div className="font-mono font-bold text-[14px] text-slate-800">{holding?.shares || 0}</div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="flex bg-slate-100 p-1 rounded-xl">
            <button onClick={() => setType("buy")} className={`flex-1 py-2 text-[13px] font-medium rounded-lg transition-all ${type === "buy" ? "bg-white shadow-sm text-rose-500" : "text-slate-500"}`}>买入 / 加仓</button>
            <button onClick={() => setType("sell")} className={`flex-1 py-2 text-[13px] font-medium rounded-lg transition-all ${type === "sell" ? "bg-white shadow-sm text-emerald-500" : "text-slate-500"}`}>卖出 / 减仓</button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1.5">交易数量</label>
              <input type="number" value={shares} onChange={e => setShares(e.target.value)} placeholder="0" className="w-full px-3 py-2.5 text-[15px] font-mono font-bold rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1.5">成交价格</label>
              <input type="number" value={price} onChange={e => setPrice(e.target.value)} placeholder="0.00" className="w-full px-3 py-2.5 text-[15px] font-mono font-bold rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {/* ★ 新增：日期选择器 */}
            <div>
              <label className="block text-[11px] text-slate-500 mb-1.5">交易日期</label>
              <input 
                type="date" 
                value={tradeDate} 
                onChange={e => setTradeDate(e.target.value)} 
                className="w-full px-3 py-2.5 text-[13px] font-mono rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" 
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1.5">手续费（选填）</label>
              <input type="number" value={fee} onChange={e => setFee(e.target.value)} placeholder="5.00" className="w-full px-3 py-2.5 text-[13px] font-mono rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" />
            </div>
          </div>

          <div className="bg-slate-50 rounded-xl p-3 text-[12px] text-slate-500 flex justify-between">
            <span>预计发生金额：</span>
            <span className="font-mono font-bold text-slate-900">¥{(Number(shares) * Number(price) || 0).toFixed(2)}</span>
          </div>
        </div>

        <div className="flex gap-2 mt-8">
          <button disabled={isSubmitting} onClick={onClose} className="flex-1 py-3.5 bg-slate-100 text-slate-600 font-medium rounded-2xl active:scale-95 transition-all">取消</button>
          <button disabled={isSubmitting} onClick={handleSubmit} className={`flex-[2] py-3.5 text-white rounded-2xl font-bold active:scale-95 transition-all ${type === "buy" ? "bg-rose-500 shadow-md shadow-rose-500/20" : "bg-emerald-500 shadow-md shadow-emerald-500/20"}`}>
            {isSubmitting ? "提交中..." : "确认提交"}
          </button>
        </div>
      </div>
    </div>
  );
}