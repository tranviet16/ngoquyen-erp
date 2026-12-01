"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { projectCreateSchema, projectSchema } from "@/lib/master-data/schemas";
import { listEntityOptions } from "@/lib/master-data/entity-service";

type ProjectFormValues = z.input<typeof projectSchema>;
type ProjectOutput = z.infer<typeof projectSchema>;
type EntityOption = { id: number; name: string };
type EntityOptionsState = { status: "loading" } | { status: "ready"; options: EntityOption[] } | { status: "error" };

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60";

interface ProjectFormProps {
  defaultValues?: Partial<ProjectFormValues>;
  onSubmit: (data: ProjectOutput) => Promise<void>;
  isSubmitting?: boolean;
  /** Form tạo dự án mới: bắt buộc chọn Chủ thể (form Sửa dự án cũ đang trống thì không bắt buộc). */
  requireEntity?: boolean;
}

/**
 * Danh sách Chủ thể cho ô chọn. Form tự tải vì nó còn được mở từ hộp thoại "Tạo mới" dùng chung (không
 * có trang nào truyền dữ liệu vào); giá trị đang chọn nằm trong form nên tải chậm / lỗi không làm mất nó.
 */
function useEntityOptions(): EntityOptionsState {
  const [state, setState] = useState<EntityOptionsState>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    listEntityOptions().then(
      (options) => !cancelled && setState({ status: "ready", options }),
      () => !cancelled && setState({ status: "error" }),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

export function ProjectForm({ defaultValues, onSubmit, isSubmitting, requireEntity = false }: ProjectFormProps) {
  const entityOptions = useEntityOptions();
  const form = useForm<ProjectFormValues, unknown, ProjectOutput>({
    resolver: zodResolver(requireEntity ? projectCreateSchema : projectSchema),
    defaultValues: {
      code: "",
      name: "",
      ownerInvestor: "",
      contractValue: "",
      startDate: "",
      endDate: "",
      status: "active",
      ...defaultValues,
    },
  });

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="code"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Mã dự án</FormLabel>
                <FormControl>
                  <Input placeholder="VD: DA-001" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="status"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Trạng thái</FormLabel>
                <FormControl>
                  <select {...field} className={SELECT_CLASS}>
                    <option value="active">Đang thực hiện</option>
                    <option value="completed">Hoàn thành</option>
                    <option value="paused">Tạm dừng</option>
                  </select>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Tên dự án</FormLabel>
              <FormControl>
                <Input placeholder="Nhập tên dự án" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="ownerInvestor"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Chủ đầu tư</FormLabel>
                <FormControl>
                  <Input placeholder="Tên chủ đầu tư (tùy chọn)" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="entityId"
            render={({ field }) => {
              const value = field.value ?? null;
              const options = entityOptions.status === "ready" ? entityOptions.options : [];
              // Chủ thể đang gán đã bị xoá mềm: vẫn hiện để ô không trống sai (lưu giữ nguyên vẫn được).
              const missingCurrent =
                value != null && entityOptions.status === "ready" && !options.some((o) => o.id === value);
              return (
                <FormItem>
                  <FormLabel>Chủ thể{requireEntity ? " *" : ""}</FormLabel>
                  <FormControl>
                    <select
                      name={field.name}
                      ref={field.ref}
                      onBlur={field.onBlur}
                      value={value == null ? "" : String(value)}
                      onChange={(e) => field.onChange(e.target.value === "" ? null : Number(e.target.value))}
                      disabled={entityOptions.status === "loading"}
                      className={SELECT_CLASS}
                    >
                      <option value="">
                        {entityOptions.status === "loading"
                          ? "Đang tải…"
                          : requireEntity
                            ? "— Chọn Chủ thể —"
                            : "— Chưa gán —"}
                      </option>
                      {missingCurrent && <option value={String(value)}>{`Chủ thể #${value} (đã xoá)`}</option>}
                      {options.map((o) => (
                        <option key={o.id} value={String(o.id)}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </FormControl>
                  {entityOptions.status === "error" && (
                    <p className="text-xs text-destructive">Không tải được danh sách Chủ thể — đóng và mở lại form.</p>
                  )}
                  {!requireEntity && value == null && entityOptions.status !== "error" && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      Chưa gán Chủ thể — công nợ vật tư của công trình này chưa ghi sổ được.
                    </p>
                  )}
                  <FormMessage />
                </FormItem>
              );
            }}
          />
        </div>

        <FormField
          control={form.control}
          name="contractValue"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Giá trị hợp đồng (VND)</FormLabel>
              <FormControl>
                <Input type="number" placeholder="0" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="startDate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Ngày khởi công</FormLabel>
                <FormControl>
                  <DateInput value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} name={field.name} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="endDate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Ngày hoàn thành dự kiến</FormLabel>
                <FormControl>
                  <DateInput value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} name={field.name} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Đang lưu..." : "Lưu"}
          </Button>
        </div>
      </form>
    </Form>
  );
}
