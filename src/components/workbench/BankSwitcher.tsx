import { useMemo } from 'react';
import { dedupeSwitchableBanks, formatBankSwitcherLabel } from '../../core/bankDedup';
import type { BankRecord } from '../../utils/quizImportTypes';
import { FluidSelect } from './FluidSelect';

export function BankSwitcher({ id, banks, value, onChange }: {
  id: string;
  banks: BankRecord[];
  value: string;
  onChange: (bankId: string) => void;
}) {
  const options = useMemo(() => {
    const unique = dedupeSwitchableBanks(banks, value);
    return unique.map((bank) => ({ value: bank.id, label: formatBankSwitcherLabel(bank, unique) }));
  }, [banks, value]);

  return <FluidSelect bankPicker id={id} testId="bank-switcher" label="当前题库" value={options.some((option) => option.value === value) ? value : options[0]?.value ?? ''} options={options} onChange={onChange} />;
}
