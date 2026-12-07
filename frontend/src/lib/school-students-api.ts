import type { Person } from "@/types/person";
import type { CreatedSchoolMembership } from "@/types/school-membership";
import { authorizedPost } from "./auth-session";
export interface CreateSchoolStudentInput {
  /** Maktab admini uchun yuborilmaydi: server o‘z maktabini oladi. */
  schoolId?: number;
  classId?: number | null;
  pnfl: string;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  gender?: "MALE" | "FEMALE" | null;
  birthDate?: string | null;
  nationality?: string | null;
  address?: string | null;
  phoneNumber?: string | null;
  mahallaId: number;
}

export interface CreatedSchoolStudent {
  person: Person;
  membership: CreatedSchoolMembership;
}

export function createSchoolStudent(
  input: CreateSchoolStudentInput,
): Promise<CreatedSchoolStudent> {
  return authorizedPost<CreatedSchoolStudent>("/school-students", input);
}

export interface CreateSchoolTeacherInput {
  /** Maktab admini uchun yuborilmaydi: server o‘z maktabini oladi. */
  schoolId?: number;
  pnfl: string;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  gender?: "MALE" | "FEMALE" | null;
  birthDate?: string | null;
  nationality?: string | null;
  address?: string | null;
  phoneNumber?: string | null;
  mahallaId?: number | null;
}

export function createSchoolTeacher(
  input: CreateSchoolTeacherInput,
): Promise<CreatedSchoolStudent> {
  return authorizedPost<CreatedSchoolStudent>("/school-teachers", input);
}
