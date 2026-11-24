"use client";

import { useState, useEffect } from "react";
import { supabase } from "../../../lib/supabase";

export default function TradeModal({
  isOpen, onClose, userId, product, holding, tradeType, onSuccess, editingTx
}: {
  isOpen: boolean;
  onClose: () => void;
  userId: string | null;
  product: any;
  holding: any;
  tradeType: "buy" | "sell";
  onSuccess: () => void;
  editingTx?: any;
}) {
  const [type, setType] = useState<"buy" | "sell">("buy");
  const [shares, setShares] = useState("");
  const [price, setPrice] = useState("");
  
  // ★ 拆分为两个状态
  const [feeCommission, setFeeCommission] = useState("");
  const [feeStamp, setFeeStamp] = useState("");
  
  const [tradeDate, setTradeDate] = useState(new Date().toISOString().split("T")[0]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      if (editingTx) {
        setType(editingTx.type);
        setShares(editingTx.shares.toString());
        setPrice(editingTx.price.toString());
        // 历史记录只存了一个总额，都塞给手续费
        setFeeCommission(editingTx.fee ? editingTx.fee.toString() : "");
        setFeeStamp("0");
        setTradeDate(editingTx.trade_date);
      } else {
        setType(tradeType);
        setShares("");
        setPrice(product?.current_price?.toString() || "");
        setFeeCommission("");
        setFeeStamp("");
        setTradeDate(new Date().toISOString().split("T")[0]);
      }
    }
  }, [isOpen, tradeType, product, editingTx]);

  // ★ 核心：自动计算手续费和印花税
  useEffect(() => {
    if (!editingTx) {
      const numShares = Number(shares);
      const numPrice = Number(price);
      
      if (numShares > 0 && numPrice > 0) {
        const amount = numShares * numPrice;
        
        // 1. 佣金：万分之 1（最低 5 元）
        const commission = Math.max(amount * 0.0001, 5.00);
        // 2. 印花税：卖出时收取，万分之 5
        const stampDuty = type === "sell" ? amount * 0.0005 : 0;
        
        setFeeCommission(commission.toFixed(2));
        setFeeStamp(stampDuty.toFixed(2));
      } else {
        setFeeCommission("");
        setFeeStamp("");
      }
    }
  }, [shares, price, type, editingTx]);

  if (!isOpen) return null;

  const handleSubmit = async () => {
    if (!product || !userId) return;
    const numShares = Number(shares);
    const numPrice = Number(price);
    // 提交时合并
    const totalFee = Number(feeCommission || 0) + Number(feeStamp || 0);

    if (!numShares || numShares <= 0) return alert("请输入正确的股数/份额");
    if (!numPrice || numPrice <= 0) return alert("请输入正确的价格");
    if (!tradeDate) return alert("请选择交易日期");

    setIsSubmitting(true);
    try {
      const amount = numShares * numPrice;
      const txData = {
        user_id: userId,
        product_id: product.id,
        type: type,
        shares: numShares,
        price: numPrice,
        amount: amount,
        fee: totalFee, // 存入数据库的依然是总费用
        trade_date: tradeDate
      };

      if (editingTx) {
        const { error } = await supabase.from("fund_stock_transactions").update(txData).eq("id", editingTx.id);
        if (error) throw new Error("修改流水失败：" + error.message);
      } else {
        const { error } = await supabase.from("fund_stock_transactions").insert(txData);
        if (error) throw new Error("写入流水失败：" + error.message);
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!editingTx || !confirm("确认删除这条交易记录吗？删除后将重新计算持仓成本。")) return;
    setIsSubmitting(true);
    try {
      const { error } = await supabase.from("fund_stock_transactions").delete().eq("id", editingTx.id);
      if (error) throw new Error("删除失败：" + error.message);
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
            <div className="text-[17px] font-bold text-slate-900">{editingTx ? "编辑记录" : (type === "buy" ? "买入" : "卖出")} {product?.name}</div>
            <div className="text-[11px] text-slate-400 font-mono mt-0.5">{product?.code}</div>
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

          <div>
            <label className="block text-[11px] text-slate-500 mb-1.5">交易日期</label>
            <input type="date" value={tradeDate} onChange={e => setTradeDate(e.target.value)} className="w-full px-3 py-2.5 text-[13px] font-mono rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" />
          </div>

          {/* ★ 拆分显示的费用 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] text-slate-500 mb-1.5 truncate" title="佣金万分之1，最低5元">手续费 (佣金0.01%最低5)</label>
              <input type="number" value={feeCommission} onChange={e => setFeeCommission(e.target.value)} placeholder="0.00" className="w-full px-3 py-2.5 text-[13px] font-mono rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" />
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-1.5 truncate" title="卖出时收取成交额的0.05%">印花税 (卖出0.05%)</label>
              <input type="number" value={feeStamp} onChange={e => setFeeStamp(e.target.value)} placeholder="0.00" className="w-full px-3 py-2.5 text-[13px] font-mono rounded-xl bg-slate-50 border-none outline-none focus:ring-2 focus:ring-purple-200" disabled={type === "buy"} />
            </div>
          </div>

          <div className="bg-slate-50 rounded-xl p-3 text-[12px] text-slate-500 flex justify-between">
            <span>发生金额：</span>
            <span className="font-mono font-bold text-slate-900">¥{(Number(shares) * Number(price) || 0).toFixed(2)}</span>
          </div>
        </div>

        <div className="flex gap-2 mt-8">
          <button disabled={isSubmitting} onClick={onClose} className="flex-1 py-3.5 bg-slate-100 text-slate-600 font-medium rounded-2xl active:scale-95 transition-all">取消</button>
          {editingTx && (
            <button disabled={isSubmitting} onClick={handleDelete} className="w-20 py-3.5 bg-rose-50 text-rose-600 font-medium rounded-2xl active:scale-95 transition-all">删除</button>
          )}
          <button disabled={isSubmitting} onClick={handleSubmit} className={`flex-[2] py-3.5 text-white rounded-2xl font-bold active:scale-95 transition-all ${type === "buy" ? "bg-rose-500 shadow-md shadow-rose-500/20" : "bg-emerald-500 shadow-md shadow-emerald-500/20"}`}>
            {isSubmitting ? "提交中..." : (editingTx ? "保存修改" : "确认提交")}
          </button>
        </div>
      </div>
    </div>
  );
}