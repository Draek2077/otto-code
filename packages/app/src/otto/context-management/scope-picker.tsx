import { useCallback } from "react";
import { View } from "react-native";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { DropdownTrigger } from "@/components/ui/dropdown-trigger";
import { styles } from "./styles";

interface Option {
  value: string;
  label: string;
}
function ScopeOption({
  option,
  selected,
  onChange,
}: {
  option: Option;
  selected: boolean;
  onChange(value: string): void;
}) {
  const select = useCallback(() => onChange(option.value), [onChange, option]);
  return (
    <DropdownMenuItem selected={selected} onSelect={select}>
      {option.label}
    </DropdownMenuItem>
  );
}
export function ContextPicker({
  label,
  value,
  options,
  onChange,
  disabled,
  display,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange(value: string): void;
  disabled?: boolean;
  display?: string;
}) {
  const current = options.find((item) => item.value === value)?.label ?? value;
  return (
    <View style={styles.picker}>
      <DropdownMenu>
        <DropdownTrigger
          size="sm"
          multiline
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={label + ": " + current}
        >
          {display ?? current}
        </DropdownTrigger>
        <DropdownMenuContent side="bottom" align="start" width={240}>
          {options.map((option) => (
            <ScopeOption
              key={option.value}
              option={option}
              selected={value === option.value}
              onChange={onChange}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
}
