"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { RecordPaymentDialog, type PayableStore } from "./RecordPaymentDialog";

export function RecordPaymentButton({ store, className = "" }: { store: PayableStore; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button className={`h-11 ${className}`} onClick={() => setOpen(true)}>
        Registrar pago
      </Button>
      {open ? <RecordPaymentDialog store={store} open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}
