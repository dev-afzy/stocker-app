export interface HookInput {
  tool_name: string;
  tool_input: {
    path?: string;
    command?: string;
    content?: string;
  };
  tool_response?: {
    exit_code?: number;
  };
}
