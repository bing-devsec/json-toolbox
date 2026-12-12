import type { InjectionKey } from 'vue';

export interface WorkbenchDropdownContext {
    selectCommand: (command: string) => void;
}

export const WORKBENCH_DROPDOWN_KEY: InjectionKey<WorkbenchDropdownContext> = Symbol('workbench-dropdown');
