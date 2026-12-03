import { useState, useCallback, useRef } from 'react';
import type { ConnectionTestResult } from '~/components/@settings/shared/service-integration';

interface UseConnectionTestOptions {
  testEndpoint: string;
  serviceName: string;
  getUserIdentifier?: (data: any) => string;
}

interface CredentialedConnectionTestOptions {
  canTest: boolean;
  request: () => Promise<Response>;
}

export function useConnectionTest(options: UseConnectionTestOptions | CredentialedConnectionTestOptions) {
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const latestTest = useRef(0);
  const request = 'request' in options ? options.request : undefined;
  const canTest = 'canTest' in options ? options.canTest : true;

  const { testEndpoint, serviceName, getUserIdentifier } =
    'testEndpoint' in options ? options : { testEndpoint: '', serviceName: '', getUserIdentifier: undefined };

  const testConnection = useCallback(async () => {
    const id = ++latestTest.current;

    const publish = (result: ConnectionTestResult) => {
      if (id === latestTest.current) {
        setTestResult(result);
      }
    };

    if (!canTest) {
      publish({ status: 'error', message: 'No token available', timestamp: Date.now() });
      return;
    }

    setTestResult({
      status: 'testing',
      message: 'Testing connection...',
    });

    try {
      if (request) {
        const response = await request();
        publish({
          status: response.ok ? 'success' : 'error',
          message: response.ok ? 'Connection successful' : `Connection failed: ${response.status}`,
          timestamp: Date.now(),
        });

        return;
      }

      const response = await fetch(testEndpoint, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (response.ok) {
        const data = await response.json();
        const userIdentifier = getUserIdentifier ? getUserIdentifier(data) : 'User';

        publish({
          status: 'success',
          message: `Connected successfully to ${serviceName} as ${userIdentifier}`,
          timestamp: Date.now(),
        });
      } else {
        const errorData = (await response.json().catch(() => ({}))) as { error?: string };
        publish({
          status: 'error',
          message: `Connection failed: ${errorData.error || `${response.status} ${response.statusText}`}`,
          timestamp: Date.now(),
        });
      }
    } catch (error) {
      publish({
        status: 'error',
        message: request
          ? 'Connection test failed'
          : `Connection failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        timestamp: Date.now(),
      });
    }
  }, [canTest, request, testEndpoint, serviceName, getUserIdentifier]);

  const clearTestResult = useCallback(() => {
    latestTest.current++;
    setTestResult(null);
  }, []);

  return {
    testResult,
    testConnection,
    clearTestResult,
    isTestingConnection: testResult?.status === 'testing',
  };
}
