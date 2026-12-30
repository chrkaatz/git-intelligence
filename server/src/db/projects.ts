import { v4 as uuidv4 } from 'uuid';
import { removeRepositoryCache } from './cache.js';
import { getDb } from './database.js';
import { deleteUploadedFolder } from './fileUtils.js';
import type { Project } from './types.js';

export async function getProjects(): Promise<Project[]> {
  const database = await getDb();
  // Sort by order (lower numbers first), then by createdAt for projects without order
  return database.data.projects
    .map((p) => ({ ...p }))
    .sort((a, b) => {
      const orderA = a.order ?? Infinity;
      const orderB = b.order ?? Infinity;
      if (orderA !== orderB) {
        return orderA - orderB;
      }
      // If order is the same, sort by createdAt
      const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return dateA - dateB;
    });
}

export async function getProject(id: string): Promise<Project | null> {
  const database = await getDb();
  const project = database.data.projects.find((p) => p.id === id);
  return project ? { ...project } : null;
}

export async function addProject(name: string, description?: string): Promise<Project> {
  const database = await getDb();
  const projects = database.data.projects;

  // Check if project with same name exists
  const existing = projects.find((p) => p.name === name);
  if (existing) {
    return { ...existing };
  }

  // Set order to be after the last project
  const maxOrder = projects.reduce((max, p) => Math.max(max, p.order ?? 0), -1);

  const newProject: Project = {
    id: uuidv4(),
    name,
    description,
    order: maxOrder + 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  database.update((draft) => {
    draft.projects.push(newProject);
  });
  return newProject;
}

export async function updateProject(
  id: string,
  updates: { name?: string; description?: string }
): Promise<Project | null> {
  const database = await getDb();
  const project = database.data.projects.find((p) => p.id === id);

  if (!project) {
    return null;
  }

  const updatedProject: Project = {
    ...project,
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  database.update((draft) => {
    draft.projects = draft.projects.map((p) => (p.id === id ? updatedProject : p));
  });
  return updatedProject;
}

export async function reorderProjects(projectIds: string[]): Promise<void> {
  const database = await getDb();

  // Update order for each project based on its position in the array
  database.update((draft) => {
    projectIds.forEach((projectId, index) => {
      const project = draft.projects.find((p) => p.id === projectId);
      if (project) {
        project.order = index;
        project.updatedAt = new Date().toISOString();
      }
    });
  });
}

export async function removeProject(id: string): Promise<void> {
  const database = await getDb();

  const repoPaths = database.data.repositories.filter((r) => r.projectId === id).map((r) => r.path);

  // Only deletes the folders of uploaded repositories
  repoPaths.forEach((repoPath) => deleteUploadedFolder(repoPath));

  database.update((draft) => {
    draft.projects = draft.projects.filter((p) => p.id !== id);
    draft.repositories = draft.repositories.filter((r) => r.projectId !== id);
    for (const repoPath of repoPaths) {
      removeRepositoryCache(draft, repoPath);
    }
  });
}
