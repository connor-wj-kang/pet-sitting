import { getServerAuth } from "@/lib/server-auth";

export const POST = async (request: Request): Promise<Response> => {
  return await getServerAuth().convexProxyHandler(request);
};
