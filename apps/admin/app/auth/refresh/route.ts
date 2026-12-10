import { getServerAuth } from "@/lib/server-auth";

export const POST = async (request: Request): Promise<Response> => {
  const response = await getServerAuth().refreshHandler(request);

  if (response.status === 401) {
    return new Response(response.body, {
      headers: response.headers,
      status: 200,
    });
  }

  return response;
};
