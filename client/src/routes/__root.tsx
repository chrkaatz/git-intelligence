import { createRootRoute } from '@tanstack/react-router';
import { AnalysisPage } from '../components/AnalysisPage';
import Layout from '../components/Layout';
import { AppProvider } from '../context/AppContext';
import { NotificationProvider } from '../context/NotificationContext';
import { OllamaProvider } from '../context/OllamaContext';
import { ProjectsSidebar } from '../components/ProjectsSidebar';

export const Route = createRootRoute({
  component: () => (
    <NotificationProvider>
      <AppProvider>
        <OllamaProvider>
          <Layout sidebar={<ProjectsSidebar />}>
            <AnalysisPage />
          </Layout>
        </OllamaProvider>
      </AppProvider>
    </NotificationProvider>
  ),
});
