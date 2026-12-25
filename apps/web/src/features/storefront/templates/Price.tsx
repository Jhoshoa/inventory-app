"use client";

import { useStoreFormat } from "@/lib/format/StoreFormatProvider";

/** Un monto del catálogo en la moneda de la tienda (StoreFormatProvider del layout público). */
export function Money({ value }: { value: string | number }) {
  return <>{useStoreFormat().formatCurrency(value)}</>;
}

/** Sticker redondo con el precio: el símbolo chico arriba ("Bs", "$", "S/") y el número. */
export function PriceSticker({ price, className = "" }: { price: string; className?: string }) {
  const { symbol, amount } = useStoreFormat().currencyParts(price);
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-full border-2 border-sf-ink bg-sf-sticker leading-none text-sf-onSticker ${className}`}
    >
      <span className="font-receipt text-[0.65em] font-bold">{symbol}</span>
      <span className="font-display">{amount}</span>
    </div>
  );
}
